import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import ExcelJS from 'exceljs';
import express, {type NextFunction, type Request, type Response} from 'express';
import {z} from 'zod';
import {
  addDaysToDateString,
  deriveAttendanceStatus,
  evaluateCheckIn,
  evaluateCheckOut,
  formatUtcForTimezone,
  getZonedDateTime,
  isValidTimezone,
  resolveWorkDate,
} from './attendance.ts';
import {
  checkApiRateLimit,
  clearLoginFailures,
  clearSessionCookie,
  csvEscape,
  decryptSecret,
  encryptSecret,
  extractClientIp,
  generateSessionToken,
  hashPassword,
  hashToken,
  isEncryptionKeyConfigured,
  isIpAuthorized,
  isLoginLocked,
  isValidImageDataUrl,
  isValidIpOrCidr,
  recordLoginFailure,
  sanitizeText,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  setSessionCookie,
  verifyCsrfForCookieAuth,
  verifyPassword,
  withPunchLock,
} from './security.ts';
import {
  createMySqlStorageAdapterForSettings,
  getStorage,
  recordAuditLog,
  switchActiveStorage,
} from './storage/index.ts';
import {
  extractSpreadsheetId,
  verifyAndBootstrapSpreadsheet,
} from './storage/sheetsAdapter.ts';
import type {
  AdminUser,
  AppSettings,
  AttendanceRecord,
  CompanyInfo,
  CorrectionRequest,
  Department,
  EmployeeUser,
  SessionRecord,
  UserRole,
} from './types.ts';

interface AuthContext {
  userId: string;
  role: UserRole;
  email: string;
  name: string;
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      clientIp?: string;
    }
  }
}

function publicAdmin(admin: AdminUser) {
  const {passwordHash: _pw, ...rest} = admin;
  void _pw;
  return rest;
}

function publicEmployee(emp: EmployeeUser) {
  const {passwordHash: _pw, ...rest} = emp;
  void _pw;
  return rest;
}

function publicSettings(settings: AppSettings) {
  return {
    ...settings,
    googleSheets: {
      serviceAccountEmail: settings.googleSheets.serviceAccountEmail,
      hasPrivateKey: Boolean(
        settings.googleSheets.privateKeyEncrypted ||
          process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
      ),
      spreadsheetId: settings.googleSheets.spreadsheetId,
      spreadsheetUrl: settings.googleSheets.spreadsheetUrl,
      worksheets: settings.googleSheets.worksheets,
    },
    mysql: {
      host: settings.mysql?.host || '',
      port: settings.mysql?.port || 3306,
      user: settings.mysql?.user || '',
      hasPassword: Boolean(
        settings.mysql?.passwordEncrypted ||
          process.env.MYSQL_PASSWORD?.trim() ||
          process.env.MYSQL_URL?.trim(),
      ),
      database: settings.mysql?.database || '',
      ssl: Boolean(settings.mysql?.ssl),
    },
    encryptionKeyConfigured: isEncryptionKeyConfigured(),
  };
}

function mergeMySqlSettings(
  existing: AppSettings,
  body: Record<string, unknown>,
): {mysql: AppSettings['mysql']; passwordUpdated: boolean} {
  const previous = existing.mysql ?? {
    host: '',
    port: 3306,
    user: '',
    passwordEncrypted: '',
    database: '',
    ssl: false,
  };

  let port = previous.port || 3306;
  const rawPort = body.mysqlPort;
  if (rawPort !== undefined && rawPort !== null && String(rawPort).trim() !== '') {
    const text = String(rawPort).trim();
    const parsed = /^\d+$/.test(text) ? Number.parseInt(text, 10) : NaN;
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      throw new Error('MySQL port must be a whole number between 1 and 65535.');
    }
    port = parsed;
  }

  const rawPassword = typeof body.mysqlPassword === 'string' ? body.mysqlPassword.trim() : '';
  const passwordUpdated = rawPassword.length > 0;
  const asString = (value: unknown, fallback: string) =>
    value === undefined || value === null ? fallback : String(value);

  return {
    mysql: {
      host: sanitizeText(asString(body.mysqlHost, previous.host || ''), 255),
      port,
      user: sanitizeText(asString(body.mysqlUser, previous.user || ''), 128),
      passwordEncrypted: passwordUpdated ? encryptSecret(rawPassword) : previous.passwordEncrypted,
      database: sanitizeText(asString(body.mysqlDatabase, previous.database || ''), 64),
      ssl: typeof body.mysqlSsl === 'boolean' ? body.mysqlSsl : previous.ssl,
    },
    passwordUpdated,
  };
}

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

async function resolveAuth(req: Request): Promise<AuthContext | null> {
  const token = extractToken(req);
  if (!token) return null;
  const store = getStorage();
  const tokenHash = hashToken(token);
  const sessions = await store.getSessions();
  const session = sessions.find((s) => s.tokenHash === tokenHash);
  if (!session) return null;
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    return null;
  }

  if (session.role === 'admin') {
    const admins = await store.getAdmins();
    const admin = admins.find((a) => a.id === session.userId && a.isActive);
    if (!admin) return null;
    return {
      userId: admin.id,
      role: 'admin',
      email: admin.email,
      name: admin.fullName,
      sessionId: session.id,
    };
  } else {
    const employees = await store.getEmployees();
    const emp = employees.find((e) => e.id === session.userId);
    if (!emp || emp.employmentStatus === 'inactive') return null;
    return {
      userId: emp.id,
      role: 'employee',
      email: emp.email,
      name: emp.fullName,
      sessionId: session.id,
    };
  }
}

async function createSession(
  req: Request,
  res: Response,
  user: {id: string; role: UserRole; email: string},
): Promise<string> {
  const store = getStorage();
  const {token, tokenHash} = generateSessionToken();
  const now = Date.now();
  const existing = (await store.getSessions()).filter(
    (s) => new Date(s.expiresAt).getTime() > now,
  );
  const record: SessionRecord = {
    id: crypto.randomUUID(),
    tokenHash,
    userId: user.id,
    role: user.role,
    email: user.email,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
    ip: req.clientIp || '0.0.0.0',
    userAgent: sanitizeText(String(req.headers['user-agent'] || ''), 240),
  };
  await store.saveSessions([record, ...existing].slice(0, 500));
  setSessionCookie(res, token);
  return token;
}

async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const auth = await resolveAuth(req);
    if (!auth) {
      res.status(401).json({error: 'Authentication required. Please sign in.'});
      return;
    }
    req.auth = auth;
    next();
  } catch (err) {
    console.error('[Auth error]', err);
    res.status(500).json({error: 'Failed to verify session.'});
  }
}

async function requireAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  await requireAuth(req, res, () => {
    if (req.auth?.role !== 'admin') {
      res.status(403).json({error: 'Administrator access required.'});
      return;
    }
    next();
  });
}

async function generateNextEmployeeId(): Promise<string> {
  const store = getStorage();
  const employees = await store.getEmployees();
  let maxNum = 0;
  for (const emp of employees) {
    const m = emp.employeeId.match(/EMP-(\d+)/);
    if (m) {
      maxNum = Math.max(maxNum, parseInt(m[1], 10));
    }
  }
  return `EMP-${String(maxNum + 1).padStart(4, '0')}`;
}

function getAllOfficeIps(settings: AppSettings): string[] {
  return settings.officeLocations.flatMap((loc) => loc.ips || []);
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use(cookieParser());
  router.use(express.json({limit: '4mb'}));

  // Security headers & request IP + rate limiting + CSRF check
  router.use((req, res, next) => {
    req.clientIp = extractClientIp(req);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cache-Control', 'no-store');

    if (!checkApiRateLimit(req.clientIp, 300)) {
      res.status(429).json({error: 'Too many requests. Please slow down and try again.'});
      return;
    }

    if (!verifyCsrfForCookieAuth(req)) {
      res.status(403).json({error: 'Cross-origin request rejected.'});
      return;
    }

    next();
  });

  // ---------------------------------------------------------------------------
  // Public Bootstrap & Health
  // ---------------------------------------------------------------------------
  router.get('/bootstrap', async (req, res) => {
    try {
      const store = getStorage();
      const [company, admins, settings, auth] = await Promise.all([
        store.getCompany(),
        store.getAdmins(),
        store.getSettings(),
        resolveAuth(req),
      ]);

      const setupCompleted = Boolean(company?.setupCompleted && admins.length > 0);
      const tz = company?.timezone || 'UTC';
      const now = new Date();
      const zoned = getZonedDateTime(now, tz);

      let user = null;
      if (auth) {
        if (auth.role === 'admin') {
          const a = admins.find((x) => x.id === auth.userId);
          if (a) user = publicAdmin(a);
        } else {
          const emps = await store.getEmployees();
          const e = emps.find((x) => x.id === auth.userId);
          if (e) user = publicEmployee(e);
        }
      }

      res.json({
        setupCompleted,
        allowSelfRegistration: settings.allowSelfRegistration,
        company: company
          ? {
              name: company.name,
              logo: company.logo,
              timezone: company.timezone,
              email: company.email,
              phone: company.phone,
              address: company.address,
            }
          : null,
        serverTimeUtc: now.toISOString(),
        serverLocalDate: zoned.date,
        serverLocalTime: zoned.time,
        clientIp: req.clientIp,
        ipRestrictionEnabled: settings.ipRestrictionEnabled,
        storageProvider: store.provider,
        user,
      });
    } catch (err) {
      console.error('[Bootstrap error]', err);
      res.status(500).json({error: 'Unable to load application status.'});
    }
  });

  router.get('/time', async (req, res) => {
    const store = getStorage();
    const company = await store.getCompany();
    const tz = company?.timezone || 'UTC';
    const now = new Date();
    const zoned = getZonedDateTime(now, tz);
    res.json({
      serverTimeUtc: now.toISOString(),
      timezone: tz,
      localDate: zoned.date,
      localTime: zoned.time,
      clientIp: req.clientIp,
    });
  });

  // ---------------------------------------------------------------------------
  // First-Time Company Setup Wizard (locked permanently after completion)
  // ---------------------------------------------------------------------------
  const setupSchema = z.object({
    companyName: z.string().min(2).max(120),
    companyLogo: z.string().max(2_200_000).optional().default(''),
    companyEmail: z.string().email().max(160),
    companyPhone: z.string().max(40).optional().default(''),
    companyAddress: z.string().max(300).optional().default(''),
    adminFullName: z.string().min(2).max(120),
    adminEmail: z.string().email().max(160),
    adminPassword: z.string().min(8).max(128),
    timezone: z.string().min(1).max(80),
    workingDays: z.array(z.number().int().min(0).max(6)).min(1),
    officeOpeningTime: z.string().regex(/^\d{2}:\d{2}$/),
    officeClosingTime: z.string().regex(/^\d{2}:\d{2}$/),
    allowedCheckInStart: z.string().regex(/^\d{2}:\d{2}$/),
    lateGraceMinutes: z.number().int().min(0).max(180),
    earlyCheckoutGraceMinutes: z.number().int().min(0).max(180).optional().default(15),
    allowMultipleSessions: z.boolean().optional().default(false),
    allowMidnightShift: z.boolean().optional().default(false),
    allowSelfRegistration: z.boolean().optional().default(false),
  });

  router.post('/setup', async (req, res) => {
    try {
      const store = getStorage();
      const [existingCompany, existingAdmins] = await Promise.all([
        store.getCompany(),
        store.getAdmins(),
      ]);

      if (existingCompany?.setupCompleted && existingAdmins.length > 0) {
        res.status(409).json({error: 'Initial company setup has already been completed.'});
        return;
      }

      const parsed = setupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Please fill out all required fields accurately.', details: parsed.error.flatten()});
        return;
      }

      const data = parsed.data;
      if (!isValidTimezone(data.timezone)) {
        res.status(400).json({error: 'Selected timezone is invalid.'});
        return;
      }
      if (data.companyLogo && !isValidImageDataUrl(data.companyLogo)) {
        res.status(400).json({error: 'Company logo must be a PNG, JPG, or WebP image under 1.5MB.'});
        return;
      }

      const now = new Date().toISOString();
      const company: CompanyInfo = {
        id: 'company-primary',
        name: sanitizeText(data.companyName, 120),
        logo: data.companyLogo || '',
        email: data.companyEmail.trim().toLowerCase(),
        phone: sanitizeText(data.companyPhone, 40),
        address: sanitizeText(data.companyAddress, 300),
        timezone: data.timezone,
        setupCompleted: true,
        setupCompletedAt: now,
        updatedAt: now,
      };

      const admin: AdminUser = {
        id: crypto.randomUUID(),
        role: 'admin',
        fullName: sanitizeText(data.adminFullName, 120),
        email: data.adminEmail.trim().toLowerCase(),
        passwordHash: await hashPassword(data.adminPassword),
        avatar: '',
        phone: sanitizeText(data.companyPhone, 40),
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };

      const currentSettings = await store.getSettings();
      const settings: AppSettings = {
        ...currentSettings,
        storageProvider: store.provider,
        workingDays: Array.from(new Set(data.workingDays)).sort(),
        officeOpeningTime: data.officeOpeningTime,
        officeClosingTime: data.officeClosingTime,
        allowedCheckInStart: data.allowedCheckInStart,
        lateGraceMinutes: data.lateGraceMinutes,
        earlyCheckoutGraceMinutes: data.earlyCheckoutGraceMinutes,
        allowMultipleSessions: data.allowMultipleSessions,
        allowMidnightShift: data.allowMidnightShift,
        allowSelfRegistration: data.allowSelfRegistration,
        updatedAt: now,
      };

      await store.saveCompany(company);
      await store.saveAdmins([admin]);
      await store.saveSettings(settings);

      const token = await createSession(req, res, {
        id: admin.id,
        role: 'admin',
        email: admin.email,
      });

      await recordAuditLog({
        actorId: admin.id,
        actorName: admin.fullName,
        actorRole: 'admin',
        action: 'company.setup_completed',
        targetType: 'company',
        targetId: company.id,
        details: `Initial setup completed for ${company.name} (${company.timezone})`,
        ip: req.clientIp || '0.0.0.0',
      });

      res.status(201).json({
        token,
        user: publicAdmin(admin),
        company,
      });
    } catch (err) {
      console.error('[Setup error]', err);
      res.status(500).json({error: 'Unable to complete company setup.'});
    }
  });

  // ---------------------------------------------------------------------------
  // Authentication (Login, Employee Registration, Logout, Me)
  // ---------------------------------------------------------------------------
  const loginSchema = z.object({
    email: z.string().email().max(160),
    password: z.string().min(1).max(128),
  });

  router.post('/auth/login', async (req, res) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Enter a valid email address and password.'});
        return;
      }

      const email = parsed.data.email.trim().toLowerCase();
      const lockoutKey = `${req.clientIp}:${email}`;
      const lock = isLoginLocked(lockoutKey);
      if (lock.locked) {
        res.status(429).json({
          error: `Too many failed sign-in attempts. Try again in ${Math.ceil(lock.remainingSeconds / 60)} minute(s).`,
        });
        return;
      }

      const store = getStorage();
      const [admins, employees] = await Promise.all([
        store.getAdmins(),
        store.getEmployees(),
      ]);

      const admin = admins.find((a) => a.email.toLowerCase() === email && a.isActive);
      if (admin && (await verifyPassword(parsed.data.password, admin.passwordHash))) {
        clearLoginFailures(lockoutKey);
        const token = await createSession(req, res, {
          id: admin.id,
          role: 'admin',
          email: admin.email,
        });
        await recordAuditLog({
          actorId: admin.id,
          actorName: admin.fullName,
          actorRole: 'admin',
          action: 'auth.login',
          targetType: 'admin',
          targetId: admin.id,
          details: 'Administrator signed in',
          ip: req.clientIp || '0.0.0.0',
        });
        res.json({token, user: publicAdmin(admin)});
        return;
      }

      const employee = employees.find((e) => e.email.toLowerCase() === email);
      if (
        employee &&
        employee.employmentStatus !== 'inactive' &&
        (await verifyPassword(parsed.data.password, employee.passwordHash))
      ) {
        clearLoginFailures(lockoutKey);
        const token = await createSession(req, res, {
          id: employee.id,
          role: 'employee',
          email: employee.email,
        });
        await recordAuditLog({
          actorId: employee.id,
          actorName: employee.fullName,
          actorRole: 'employee',
          action: 'auth.login',
          targetType: 'employee',
          targetId: employee.id,
          details: `Employee ${employee.employeeId} signed in`,
          ip: req.clientIp || '0.0.0.0',
        });
        res.json({token, user: publicEmployee(employee)});
        return;
      }

      recordLoginFailure(lockoutKey);
      res.status(401).json({error: 'Invalid email address or password.'});
    } catch (err) {
      console.error('[Login error]', err);
      res.status(500).json({error: 'Unable to sign in right now.'});
    }
  });

  const registerSchema = z.object({
    fullName: z.string().min(2).max(120),
    email: z.string().email().max(160),
    password: z.string().min(8).max(128),
    phone: z.string().max(40).optional().default(''),
    department: z.string().max(80).optional().default('General'),
    designation: z.string().max(80).optional().default('Staff'),
  });

  router.post('/auth/register', async (req, res) => {
    try {
      const store = getStorage();
      const [settings, admins, employees] = await Promise.all([
        store.getSettings(),
        store.getAdmins(),
        store.getEmployees(),
      ]);

      if (!settings.allowSelfRegistration) {
        res.status(403).json({
          error: 'Self-registration is disabled. Contact your administrator to create an account.',
        });
        return;
      }

      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Please provide valid registration details (password min 8 characters).'});
        return;
      }

      const email = parsed.data.email.trim().toLowerCase();
      if (
        admins.some((a) => a.email.toLowerCase() === email) ||
        employees.some((e) => e.email.toLowerCase() === email)
      ) {
        res.status(409).json({error: 'An account with this email already exists.'});
        return;
      }

      const company = await store.getCompany();
      const tz = company?.timezone || 'UTC';
      const now = new Date().toISOString();
      const employee: EmployeeUser = {
        id: crypto.randomUUID(),
        employeeId: await generateNextEmployeeId(),
        role: 'employee',
        fullName: sanitizeText(parsed.data.fullName, 120),
        email,
        passwordHash: await hashPassword(parsed.data.password),
        phone: sanitizeText(parsed.data.phone, 40),
        avatar: '',
        department: sanitizeText(parsed.data.department, 80) || 'General',
        designation: sanitizeText(parsed.data.designation, 80) || 'Employee',
        joiningDate: getZonedDateTime(new Date(), tz).date,
        employmentStatus: 'active',
        address: '',
        emergencyContact: '',
        allowRemote: false,
        createdAt: now,
        updatedAt: now,
      };

      await store.saveEmployees([...employees, employee]);
      const token = await createSession(req, res, {
        id: employee.id,
        role: 'employee',
        email: employee.email,
      });

      await recordAuditLog({
        actorId: employee.id,
        actorName: employee.fullName,
        actorRole: 'employee',
        action: 'employee.self_registered',
        targetType: 'employee',
        targetId: employee.id,
        details: `${employee.employeeId} self-registered`,
        ip: req.clientIp || '0.0.0.0',
      });

      res.status(201).json({token, user: publicEmployee(employee)});
    } catch (err) {
      console.error('[Register error]', err);
      res.status(500).json({error: 'Unable to create account.'});
    }
  });

  router.post('/auth/logout', async (req, res) => {
    try {
      const token = extractToken(req);
      if (token) {
        const store = getStorage();
        const tokenHash = hashToken(token);
        const sessions = await store.getSessions();
        await store.saveSessions(sessions.filter((s) => s.tokenHash !== tokenHash));
      }
      clearSessionCookie(res);
      res.json({ok: true});
    } catch {
      clearSessionCookie(res);
      res.json({ok: true});
    }
  });

  router.get('/departments/public', async (_req, res) => {
    const store = getStorage();
    const depts = await store.getDepartments();
    res.json({departments: depts.map((d) => ({id: d.id, name: d.name}))});
  });

  // ---------------------------------------------------------------------------
  // Employee Self-Service Endpoints
  // ---------------------------------------------------------------------------
  router.get('/employee/dashboard', requireAuth, async (req, res) => {
    try {
      if (req.auth!.role !== 'employee') {
        res.status(403).json({error: 'Employee portal is for employee accounts.'});
        return;
      }

      const store = getStorage();
      const [employees, attendance, corrections, company, settings] = await Promise.all([
        store.getEmployees(),
        store.getAttendance(),
        store.getCorrections(),
        store.getCompany(),
        store.getSettings(),
      ]);

      const employee = employees.find((e) => e.id === req.auth!.userId);
      if (!employee) {
        res.status(404).json({error: 'Employee record not found.'});
        return;
      }

      const tz = company?.timezone || 'UTC';
      const now = new Date();
      const workDate = resolveWorkDate(now, tz, settings);
      const zoned = getZonedDateTime(now, tz);
      const currentMonth = zoned.date.slice(0, 7);
      const weekStart = addDaysToDateString(zoned.date, -zoned.dayOfWeek);

      const myRecords = attendance
        .filter((r) => r.employeeInternalId === employee.id)
        .sort((a, b) => (b.checkInTime || b.workDate).localeCompare(a.checkInTime || a.workDate));

      const todayRecords = myRecords
        .filter((r) => r.workDate === workDate)
        .sort((a, b) => a.sessionNumber - b.sessionNumber);

      const activeSession = todayRecords.find((r) => r.checkInTime && !r.checkOutTime) || null;
      const latestToday = todayRecords[todayRecords.length - 1] || null;

      const todayHours = Math.round(
        todayRecords.reduce((sum, r) => {
          if (r.checkOutTime) return sum + r.workingHours;
          if (r.checkInTime) {
            return sum + (now.getTime() - new Date(r.checkInTime).getTime()) / 3_600_000;
          }
          return sum;
        }, 0) * 100,
      ) / 100;

      const weekRecords = myRecords.filter((r) => r.workDate >= weekStart && r.workDate <= zoned.date);
      const monthRecords = myRecords.filter((r) => r.workDate.startsWith(currentMonth));

      const monthDaysPresent = new Set(monthRecords.filter((r) => r.checkInTime).map((r) => r.workDate)).size;
      const monthLateCount = monthRecords.filter((r) => r.isLate).length;
      const monthHours = Math.round(monthRecords.reduce((sum, r) => sum + (r.workingHours || 0), 0) * 100) / 100;
      const weekHours = Math.round(weekRecords.reduce((sum, r) => sum + (r.workingHours || 0), 0) * 100) / 100;

      const networkAuthorized =
        !settings.ipRestrictionEnabled ||
        settings.allowRemoteAttendance ||
        employee.allowRemote ||
        isIpAuthorized(req.clientIp || '0.0.0.0', settings.allowedIps, settings.allowedCidrs, getAllOfficeIps(settings));

      const myCorrections = corrections
        .filter((c) => c.employeeInternalId === employee.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const canCheckIn =
        !activeSession &&
        (todayRecords.length === 0 || settings.allowMultipleSessions);
      const canCheckOut = Boolean(activeSession);

      res.json({
        employee: publicEmployee(employee),
        company: company ? {name: company.name, logo: company.logo, timezone: tz} : null,
        serverTimeUtc: now.toISOString(),
        workDate,
        localDate: zoned.date,
        localTime: zoned.time,
        clientIp: req.clientIp,
        ipRestrictionEnabled: settings.ipRestrictionEnabled,
        networkAuthorized,
        allowMultipleSessions: settings.allowMultipleSessions,
        officeSchedule: {
          openingTime: settings.officeOpeningTime,
          closingTime: settings.officeClosingTime,
          allowedCheckInStart: settings.allowedCheckInStart,
          lateGraceMinutes: settings.lateGraceMinutes,
          allowMidnightShift: settings.allowMidnightShift,
        },
        today: {
          records: todayRecords,
          activeSession,
          latestRecord: latestToday,
          totalHours: todayHours,
          canCheckIn,
          canCheckOut,
        },
        summaries: {
          weekHours,
          weekDays: new Set(weekRecords.filter((r) => r.checkInTime).map((r) => r.workDate)).size,
          monthHours,
          monthDaysPresent,
          monthLateCount,
        },
        history: myRecords.slice(0, 90),
        corrections: myCorrections.slice(0, 30),
      });
    } catch (err) {
      console.error('[Employee dashboard error]', err);
      res.status(500).json({error: 'Unable to load attendance dashboard.'});
    }
  });

  router.post('/employee/check-in', requireAuth, async (req, res) => {
    try {
      if (req.auth!.role !== 'employee') {
        res.status(403).json({error: 'Only employee accounts can check in.'});
        return;
      }

      const result = await withPunchLock(req.auth!.userId, async () => {
        const store = getStorage();
        const [employees, attendance, company, settings] = await Promise.all([
          store.getEmployees(),
          store.getAttendance(),
          store.getCompany(),
          store.getSettings(),
        ]);

        const employee = employees.find((e) => e.id === req.auth!.userId);
        if (!employee || employee.employmentStatus === 'inactive') {
          return {status: 403, body: {error: 'Your account is inactive.'}};
        }

        const clientIp = req.clientIp || '0.0.0.0';
        const ipAllowed =
          !settings.ipRestrictionEnabled ||
          settings.allowRemoteAttendance ||
          employee.allowRemote ||
          isIpAuthorized(clientIp, settings.allowedIps, settings.allowedCidrs, getAllOfficeIps(settings));

        if (!ipAllowed) {
          return {
            status: 403,
            body: {
              error: `Check-in rejected: your current IP address (${clientIp}) is outside the authorized company network.`,
            },
          };
        }

        const tz = company?.timezone || 'UTC';
        const now = new Date(); // Authoritative server timestamp
        const workDate = resolveWorkDate(now, tz, settings);

        const todayRecords = attendance.filter(
          (r) => r.employeeInternalId === employee.id && r.workDate === workDate,
        );

        const openSession = todayRecords.find((r) => r.checkInTime && !r.checkOutTime);
        if (openSession) {
          return {status: 409, body: {error: 'You are already checked in for this shift.'}};
        }

        if (todayRecords.length > 0 && !settings.allowMultipleSessions) {
          return {
            status: 409,
            body: {
              error: 'You have already completed attendance for today. Multiple sessions are disabled.',
            },
          };
        }

        const evaluation = evaluateCheckIn(now, tz, settings);
        if (!evaluation.allowed) {
          return {status: 403, body: {error: evaluation.reason || 'Check-in is not allowed at this time.'}};
        }

        const nowIso = now.toISOString();
        const record: AttendanceRecord = {
          id: crypto.randomUUID(),
          employeeInternalId: employee.id,
          employeeId: employee.employeeId,
          employeeName: employee.fullName,
          department: employee.department,
          workDate,
          sessionNumber: todayRecords.length + 1,
          checkInTime: nowIso,
          checkOutTime: null,
          checkInIp: clientIp,
          checkOutIp: '',
          workingHours: 0,
          isLate: evaluation.isLate,
          lateMinutes: evaluation.lateMinutes,
          isEarlyCheckout: false,
          earlyMinutes: 0,
          status: evaluation.isLate ? 'late' : 'checked_in',
          source: 'self',
          notes: '',
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        await store.saveAttendance([record, ...attendance]);
        await recordAuditLog({
          actorId: employee.id,
          actorName: employee.fullName,
          actorRole: 'employee',
          action: 'attendance.check_in',
          targetType: 'attendance',
          targetId: record.id,
          details: `Checked in at ${formatUtcForTimezone(nowIso, tz)} (${tz})${evaluation.isLate ? ` · Late by ${evaluation.lateMinutes}m` : ''}`,
          ip: clientIp,
        });

        return {
          status: 201,
          body: {
            record,
            message: evaluation.isLate
              ? `Checked in at ${formatUtcForTimezone(nowIso, tz)} (Late by ${evaluation.lateMinutes} min).`
              : `Checked in successfully at ${formatUtcForTimezone(nowIso, tz)}.`,
          },
        };
      });

      res.status(result.status).json(result.body);
    } catch (err) {
      res.status(409).json({error: (err as Error).message || 'Unable to process check-in.'});
    }
  });

  router.post('/employee/check-out', requireAuth, async (req, res) => {
    try {
      if (req.auth!.role !== 'employee') {
        res.status(403).json({error: 'Only employee accounts can check out.'});
        return;
      }

      const result = await withPunchLock(req.auth!.userId, async () => {
        const store = getStorage();
        const [employees, attendance, company, settings] = await Promise.all([
          store.getEmployees(),
          store.getAttendance(),
          store.getCompany(),
          store.getSettings(),
        ]);

        const employee = employees.find((e) => e.id === req.auth!.userId);
        if (!employee || employee.employmentStatus === 'inactive') {
          return {status: 403, body: {error: 'Your account is inactive.'}};
        }

        const clientIp = req.clientIp || '0.0.0.0';
        const ipAllowed =
          !settings.ipRestrictionEnabled ||
          settings.allowRemoteAttendance ||
          employee.allowRemote ||
          isIpAuthorized(clientIp, settings.allowedIps, settings.allowedCidrs, getAllOfficeIps(settings));

        if (!ipAllowed) {
          return {
            status: 403,
            body: {
              error: `Check-out rejected: your current IP address (${clientIp}) is outside the authorized company network.`,
            },
          };
        }

        const tz = company?.timezone || 'UTC';
        const now = new Date(); // Authoritative server timestamp
        const workDate = resolveWorkDate(now, tz, settings);

        // Find open session on current shift date (or latest open session if overnight crossed)
        let idx = attendance.findIndex(
          (r) =>
            r.employeeInternalId === employee.id &&
            r.workDate === workDate &&
            r.checkInTime &&
            !r.checkOutTime,
        );
        if (idx === -1 && settings.allowMidnightShift) {
          idx = attendance.findIndex(
            (r) =>
              r.employeeInternalId === employee.id &&
              r.checkInTime &&
              !r.checkOutTime,
          );
        }

        if (idx === -1) {
          return {
            status: 409,
            body: {error: 'You cannot check out before checking in.'},
          };
        }

        const existing = attendance[idx];
        const evaluation = evaluateCheckOut(existing.checkInTime!, now, tz, settings);
        const nowIso = now.toISOString();

        const updatedRecord: AttendanceRecord = {
          ...existing,
          checkOutTime: nowIso,
          checkOutIp: clientIp,
          workingHours: evaluation.workingHours,
          isEarlyCheckout: evaluation.isEarlyCheckout,
          earlyMinutes: evaluation.earlyMinutes,
          updatedAt: nowIso,
        };
        updatedRecord.status = deriveAttendanceStatus(updatedRecord, settings);

        const nextList = [...attendance];
        nextList[idx] = updatedRecord;
        await store.saveAttendance(nextList);

        await recordAuditLog({
          actorId: employee.id,
          actorName: employee.fullName,
          actorRole: 'employee',
          action: 'attendance.check_out',
          targetType: 'attendance',
          targetId: updatedRecord.id,
          details: `Checked out at ${formatUtcForTimezone(nowIso, tz)} (${updatedRecord.workingHours}h worked)`,
          ip: clientIp,
        });

        return {
          status: 200,
          body: {
            record: updatedRecord,
            message: `Checked out at ${formatUtcForTimezone(nowIso, tz)}. Total shift: ${updatedRecord.workingHours.toFixed(2)} hrs.`,
          },
        };
      });

      res.status(result.status).json(result.body);
    } catch (err) {
      res.status(409).json({error: (err as Error).message || 'Unable to process check-out.'});
    }
  });

  const profileUpdateSchema = z.object({
    fullName: z.string().min(2).max(120),
    phone: z.string().max(40).optional().default(''),
    address: z.string().max(300).optional().default(''),
    emergencyContact: z.string().max(120).optional().default(''),
    avatar: z.string().max(2_200_000).optional(),
  });

  router.put('/employee/profile', requireAuth, async (req, res) => {
    try {
      if (req.auth!.role !== 'employee') {
        res.status(403).json({error: 'Employee account required.'});
        return;
      }
      const parsed = profileUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid profile details.'});
        return;
      }
      if (parsed.data.avatar !== undefined && !isValidImageDataUrl(parsed.data.avatar)) {
        res.status(400).json({error: 'Profile picture must be PNG, JPG, or WebP under 1.5MB.'});
        return;
      }

      const store = getStorage();
      const employees = await store.getEmployees();
      const idx = employees.findIndex((e) => e.id === req.auth!.userId);
      if (idx === -1) {
        res.status(404).json({error: 'Employee not found.'});
        return;
      }

      const updated: EmployeeUser = {
        ...employees[idx],
        fullName: sanitizeText(parsed.data.fullName, 120),
        phone: sanitizeText(parsed.data.phone, 40),
        address: sanitizeText(parsed.data.address, 300),
        emergencyContact: sanitizeText(parsed.data.emergencyContact, 120),
        avatar: parsed.data.avatar !== undefined ? parsed.data.avatar : employees[idx].avatar,
        updatedAt: new Date().toISOString(),
      };
      employees[idx] = updated;
      await store.saveEmployees(employees);
      res.json({employee: publicEmployee(updated)});
    } catch (err) {
      console.error('[Employee profile error]', err);
      res.status(500).json({error: 'Unable to update profile.'});
    }
  });

  const passwordChangeSchema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  });

  router.put('/account/password', requireAuth, async (req, res) => {
    try {
      const parsed = passwordChangeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'New password must be at least 8 characters.'});
        return;
      }
      const store = getStorage();
      if (req.auth!.role === 'admin') {
        const admins = await store.getAdmins();
        const idx = admins.findIndex((a) => a.id === req.auth!.userId);
        if (idx === -1) {
          res.status(404).json({error: 'Account not found.'});
          return;
        }
        const ok = await verifyPassword(parsed.data.currentPassword, admins[idx].passwordHash);
        if (!ok) {
          res.status(400).json({error: 'Current password is incorrect.'});
          return;
        }
        admins[idx] = {
          ...admins[idx],
          passwordHash: await hashPassword(parsed.data.newPassword),
          updatedAt: new Date().toISOString(),
        };
        await store.saveAdmins(admins);
      } else {
        const employees = await store.getEmployees();
        const idx = employees.findIndex((e) => e.id === req.auth!.userId);
        if (idx === -1) {
          res.status(404).json({error: 'Account not found.'});
          return;
        }
        const ok = await verifyPassword(parsed.data.currentPassword, employees[idx].passwordHash);
        if (!ok) {
          res.status(400).json({error: 'Current password is incorrect.'});
          return;
        }
        employees[idx] = {
          ...employees[idx],
          passwordHash: await hashPassword(parsed.data.newPassword),
          updatedAt: new Date().toISOString(),
        };
        await store.saveEmployees(employees);
      }
      res.json({ok: true, message: 'Password updated successfully.'});
    } catch {
      res.status(500).json({error: 'Unable to update password.'});
    }
  });

  const correctionCreateSchema = z.object({
    attendanceId: z.string().nullable().optional(),
    workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    requestedCheckIn: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
    requestedCheckOut: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
    reason: z.string().min(4).max(500),
  });

  router.post('/employee/corrections', requireAuth, async (req, res) => {
    try {
      if (req.auth!.role !== 'employee') {
        res.status(403).json({error: 'Employee account required.'});
        return;
      }
      const parsed = correctionCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Please enter a valid date and reason for the correction request.'});
        return;
      }
      const store = getStorage();
      const [employees, corrections] = await Promise.all([
        store.getEmployees(),
        store.getCorrections(),
      ]);
      const emp = employees.find((e) => e.id === req.auth!.userId);
      if (!emp) {
        res.status(404).json({error: 'Employee not found.'});
        return;
      }

      const entry: CorrectionRequest = {
        id: crypto.randomUUID(),
        employeeInternalId: emp.id,
        employeeId: emp.employeeId,
        employeeName: emp.fullName,
        department: emp.department,
        attendanceId: parsed.data.attendanceId || null,
        workDate: parsed.data.workDate,
        requestedCheckIn: parsed.data.requestedCheckIn || null,
        requestedCheckOut: parsed.data.requestedCheckOut || null,
        reason: sanitizeText(parsed.data.reason, 500),
        status: 'pending',
        adminNote: '',
        reviewedBy: null,
        reviewedAt: null,
        createdAt: new Date().toISOString(),
      };
      await store.saveCorrections([entry, ...corrections]);
      res.status(201).json({correction: entry});
    } catch {
      res.status(500).json({error: 'Unable to submit correction request.'});
    }
  });

  // ---------------------------------------------------------------------------
  // Admin Overview & Live Attendance
  // ---------------------------------------------------------------------------
  router.get('/admin/overview', requireAdmin, async (_req, res) => {
    try {
      const store = getStorage();
      const [employees, attendance, departments, corrections, company, settings, auditLogs] =
        await Promise.all([
          store.getEmployees(),
          store.getAttendance(),
          store.getDepartments(),
          store.getCorrections(),
          store.getCompany(),
          store.getSettings(),
          store.getAuditLogs(),
        ]);

      const tz = company?.timezone || 'UTC';
      const now = new Date();
      const todayDate = resolveWorkDate(now, tz, settings);
      const currentMonth = todayDate.slice(0, 7);

      const activeEmployees = employees.filter((e) => e.employmentStatus === 'active');
      const todayRecords = attendance.filter((r) => r.workDate === todayDate);

      const checkedInEmpIds = new Set(
        todayRecords.filter((r) => r.checkInTime && !r.checkOutTime).map((r) => r.employeeInternalId),
      );
      const checkedOutEmpIds = new Set(
        todayRecords
          .filter((r) => r.checkInTime && r.checkOutTime && !checkedInEmpIds.has(r.employeeInternalId))
          .map((r) => r.employeeInternalId),
      );
      const presentEmpIds = new Set(
        todayRecords.filter((r) => r.checkInTime).map((r) => r.employeeInternalId),
      );

      const lateToday = todayRecords.filter((r) => r.isLate).length;
      const earlyCheckoutsToday = todayRecords.filter((r) => r.isEarlyCheckout).length;
      const absentToday = Math.max(
        0,
        activeEmployees.filter((e) => !presentEmpIds.has(e.id)).length,
      );

      const totalHoursToday = Math.round(
        todayRecords.reduce((sum, r) => {
          if (r.checkOutTime) return sum + (r.workingHours || 0);
          if (r.checkInTime) {
            return sum + (now.getTime() - new Date(r.checkInTime).getTime()) / 3_600_000;
          }
          return sum;
        }, 0) * 100,
      ) / 100;

      const attendancePercentage =
        activeEmployees.length > 0
          ? Math.round((presentEmpIds.size / activeEmployees.length) * 1000) / 10
          : 0;

      // Last 14 days trend chart data
      const dailyTrend: Array<{
        date: string;
        label: string;
        present: number;
        late: number;
        absent: number;
        hours: number;
      }> = [];
      for (let i = 13; i >= 0; i--) {
        const d = addDaysToDateString(todayDate, -i);
        const dayRecs = attendance.filter((r) => r.workDate === d);
        const presentCount = new Set(dayRecs.filter((r) => r.checkInTime).map((r) => r.employeeInternalId)).size;
        const lateCount = dayRecs.filter((r) => r.isLate).length;
        const hoursSum = Math.round(dayRecs.reduce((s, r) => s + (r.workingHours || 0), 0) * 10) / 10;
        const dayObj = new Date(`${d}T12:00:00Z`);
        const label = dayObj.toLocaleDateString('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'});
        dailyTrend.push({
          date: d,
          label,
          present: presentCount,
          late: lateCount,
          absent: Math.max(0, activeEmployees.length - presentCount),
          hours: hoursSum,
        });
      }

      // Monthly department breakdown
      const monthRecords = attendance.filter((r) => r.workDate.startsWith(currentMonth));
      const departmentBreakdown = departments.map((dept) => {
        const deptEmps = activeEmployees.filter((e) => e.department === dept.name);
        const deptPresentToday = deptEmps.filter((e) => presentEmpIds.has(e.id)).length;
        const deptMonthHours = Math.round(
          monthRecords
            .filter((r) => r.department === dept.name)
            .reduce((s, r) => s + (r.workingHours || 0), 0) * 10,
        ) / 10;
        return {
          name: dept.name,
          totalEmployees: deptEmps.length,
          presentToday: deptPresentToday,
          monthHours: deptMonthHours,
        };
      });

      const monthlyStats = {
        month: currentMonth,
        totalRecords: monthRecords.length,
        totalHours: Math.round(monthRecords.reduce((s, r) => s + (r.workingHours || 0), 0) * 10) / 10,
        lateArrivals: monthRecords.filter((r) => r.isLate).length,
        earlyCheckouts: monthRecords.filter((r) => r.isEarlyCheckout).length,
        pendingCorrections: corrections.filter((c) => c.status === 'pending').length,
      };

      res.json({
        timezone: tz,
        todayDate,
        serverTimeUtc: now.toISOString(),
        stats: {
          totalEmployees: employees.length,
          activeEmployees: activeEmployees.length,
          checkedInNow: checkedInEmpIds.size,
          checkedOutToday: checkedOutEmpIds.size,
          absentToday,
          lateToday,
          earlyCheckoutsToday,
          totalHoursToday,
          attendancePercentage,
          pendingCorrections: monthlyStats.pendingCorrections,
        },
        monthlyStats,
        dailyTrend,
        departmentBreakdown,
        recentActivities: auditLogs.slice(0, 12),
      });
    } catch (err) {
      console.error('[Overview error]', err);
      res.status(500).json({error: 'Unable to load dashboard analytics.'});
    }
  });

  router.get('/admin/live-attendance', requireAdmin, async (_req, res) => {
    try {
      const store = getStorage();
      const [attendance, employees, company, settings] = await Promise.all([
        store.getAttendance(),
        store.getEmployees(),
        store.getCompany(),
        store.getSettings(),
      ]);

      const tz = company?.timezone || 'UTC';
      const now = new Date();
      const todayDate = resolveWorkDate(now, tz, settings);

      const todayRecords = attendance
        .filter((r) => r.workDate === todayDate)
        .map((r) => {
          const liveHours = r.checkOutTime
            ? r.workingHours
            : r.checkInTime
              ? Math.round(((now.getTime() - new Date(r.checkInTime).getTime()) / 3_600_000) * 100) / 100
              : 0;
          return {...r, workingHours: liveHours};
        })
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

      const currentlyWorking = todayRecords.filter((r) => r.checkInTime && !r.checkOutTime);
      const checkedOutOrOther = todayRecords.filter((r) => !(r.checkInTime && !r.checkOutTime));

      const presentIds = new Set(todayRecords.map((r) => r.employeeInternalId));
      const notCheckedIn = employees
        .filter((e) => e.employmentStatus === 'active' && !presentIds.has(e.id))
        .map((e) => ({
          id: e.id,
          employeeId: e.employeeId,
          fullName: e.fullName,
          department: e.department,
          designation: e.designation,
        }));

      res.json({
        timezone: tz,
        todayDate,
        serverTimeUtc: now.toISOString(),
        currentlyWorking,
        completedToday: checkedOutOrOther,
        notCheckedIn,
      });
    } catch {
      res.status(500).json({error: 'Unable to load live attendance.'});
    }
  });

  // ---------------------------------------------------------------------------
  // Employees CRUD (Admin)
  // ---------------------------------------------------------------------------
  const employeeCreateSchema = z.object({
    fullName: z.string().min(2).max(120),
    email: z.string().email().max(160),
    password: z.string().min(8).max(128),
    phone: z.string().max(40).optional().default(''),
    avatar: z.string().max(2_200_000).optional().default(''),
    department: z.string().min(1).max(80),
    designation: z.string().min(1).max(80),
    joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    employmentStatus: z.enum(['active', 'inactive', 'on_leave']).default('active'),
    address: z.string().max(300).optional().default(''),
    emergencyContact: z.string().max(120).optional().default(''),
    allowRemote: z.boolean().optional().default(false),
  });

  router.get('/admin/employees', requireAdmin, async (_req, res) => {
    const store = getStorage();
    const employees = await store.getEmployees();
    res.json({employees: employees.map(publicEmployee)});
  });

  router.post('/admin/employees', requireAdmin, async (req, res) => {
    try {
      const parsed = employeeCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Please complete all required employee fields (min 8-char password).'});
        return;
      }
      if (parsed.data.avatar && !isValidImageDataUrl(parsed.data.avatar)) {
        res.status(400).json({error: 'Profile picture must be PNG, JPG, or WebP under 1.5MB.'});
        return;
      }

      const store = getStorage();
      const [admins, employees] = await Promise.all([
        store.getAdmins(),
        store.getEmployees(),
      ]);

      const email = parsed.data.email.trim().toLowerCase();
      if (
        admins.some((a) => a.email.toLowerCase() === email) ||
        employees.some((e) => e.email.toLowerCase() === email)
      ) {
        res.status(409).json({error: 'An account with this email already exists.'});
        return;
      }

      const now = new Date().toISOString();
      const employee: EmployeeUser = {
        id: crypto.randomUUID(),
        employeeId: await generateNextEmployeeId(),
        role: 'employee',
        fullName: sanitizeText(parsed.data.fullName, 120),
        email,
        passwordHash: await hashPassword(parsed.data.password),
        phone: sanitizeText(parsed.data.phone, 40),
        avatar: parsed.data.avatar || '',
        department: sanitizeText(parsed.data.department, 80),
        designation: sanitizeText(parsed.data.designation, 80),
        joiningDate: parsed.data.joiningDate,
        employmentStatus: parsed.data.employmentStatus,
        address: sanitizeText(parsed.data.address, 300),
        emergencyContact: sanitizeText(parsed.data.emergencyContact, 120),
        allowRemote: parsed.data.allowRemote,
        createdAt: now,
        updatedAt: now,
      };

      await store.saveEmployees([employee, ...employees]);
      await recordAuditLog({
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        actorRole: 'admin',
        action: 'employee.created',
        targetType: 'employee',
        targetId: employee.id,
        details: `Created employee ${employee.employeeId} (${employee.fullName})`,
        ip: req.clientIp || '0.0.0.0',
      });

      res.status(201).json({employee: publicEmployee(employee)});
    } catch {
      res.status(500).json({error: 'Unable to create employee.'});
    }
  });

  const employeeUpdateSchema = z.object({
    fullName: z.string().min(2).max(120),
    email: z.string().email().max(160),
    newPassword: z.string().min(8).max(128).optional().or(z.literal('')),
    phone: z.string().max(40).optional().default(''),
    avatar: z.string().max(2_200_000).optional(),
    department: z.string().min(1).max(80),
    designation: z.string().min(1).max(80),
    joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    employmentStatus: z.enum(['active', 'inactive', 'on_leave']),
    address: z.string().max(300).optional().default(''),
    emergencyContact: z.string().max(120).optional().default(''),
    allowRemote: z.boolean().optional().default(false),
  });

  router.put('/admin/employees/:id', requireAdmin, async (req, res) => {
    try {
      const parsed = employeeUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid employee update fields.'});
        return;
      }
      if (parsed.data.avatar !== undefined && !isValidImageDataUrl(parsed.data.avatar)) {
        res.status(400).json({error: 'Profile picture must be PNG, JPG, or WebP under 1.5MB.'});
        return;
      }

      const store = getStorage();
      const [admins, employees] = await Promise.all([
        store.getAdmins(),
        store.getEmployees(),
      ]);
      const idx = employees.findIndex((e) => e.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({error: 'Employee not found.'});
        return;
      }

      const email = parsed.data.email.trim().toLowerCase();
      if (
        admins.some((a) => a.email.toLowerCase() === email) ||
        employees.some((e, i) => i !== idx && e.email.toLowerCase() === email)
      ) {
        res.status(409).json({error: 'Another account already uses this email address.'});
        return;
      }

      const prev = employees[idx];
      const updated: EmployeeUser = {
        ...prev,
        fullName: sanitizeText(parsed.data.fullName, 120),
        email,
        passwordHash:
          parsed.data.newPassword && parsed.data.newPassword.length >= 8
            ? await hashPassword(parsed.data.newPassword)
            : prev.passwordHash,
        phone: sanitizeText(parsed.data.phone, 40),
        avatar: parsed.data.avatar !== undefined ? parsed.data.avatar : prev.avatar,
        department: sanitizeText(parsed.data.department, 80),
        designation: sanitizeText(parsed.data.designation, 80),
        joiningDate: parsed.data.joiningDate,
        employmentStatus: parsed.data.employmentStatus,
        address: sanitizeText(parsed.data.address, 300),
        emergencyContact: sanitizeText(parsed.data.emergencyContact, 120),
        allowRemote: parsed.data.allowRemote,
        updatedAt: new Date().toISOString(),
      };

      employees[idx] = updated;
      await store.saveEmployees(employees);

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        actorRole: 'admin',
        action: 'employee.updated',
        targetType: 'employee',
        targetId: updated.id,
        details: `Updated ${updated.employeeId} (${updated.fullName}) · status: ${updated.employmentStatus}`,
        ip: req.clientIp || '0.0.0.0',
      });

      res.json({employee: publicEmployee(updated)});
    } catch {
      res.status(500).json({error: 'Unable to update employee.'});
    }
  });

  // ---------------------------------------------------------------------------
  // Departments CRUD
  // ---------------------------------------------------------------------------
  const deptSchema = z.object({
    name: z.string().min(2).max(80),
    description: z.string().max(240).optional().default(''),
  });

  router.get('/admin/departments', requireAdmin, async (_req, res) => {
    const store = getStorage();
    const [departments, employees] = await Promise.all([
      store.getDepartments(),
      store.getEmployees(),
    ]);
    const list = departments.map((d) => ({
      ...d,
      employeeCount: employees.filter((e) => e.department === d.name).length,
    }));
    res.json({departments: list});
  });

  router.post('/admin/departments', requireAdmin, async (req, res) => {
    const parsed = deptSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({error: 'Enter a valid department name.'});
      return;
    }
    const store = getStorage();
    const departments = await store.getDepartments();
    const name = sanitizeText(parsed.data.name, 80);
    if (departments.some((d) => d.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({error: 'Department already exists.'});
      return;
    }
    const now = new Date().toISOString();
    const dept: Department = {
      id: crypto.randomUUID(),
      name,
      description: sanitizeText(parsed.data.description, 240),
      createdAt: now,
      updatedAt: now,
    };
    await store.saveDepartments([...departments, dept]);
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      actorRole: 'admin',
      action: 'department.created',
      targetType: 'department',
      targetId: dept.id,
      details: `Created department ${dept.name}`,
      ip: req.clientIp || '0.0.0.0',
    });
    res.status(201).json({department: dept});
  });

  router.delete('/admin/departments/:id', requireAdmin, async (req, res) => {
    const store = getStorage();
    const departments = await store.getDepartments();
    const target = departments.find((d) => d.id === req.params.id);
    if (!target) {
      res.status(404).json({error: 'Department not found.'});
      return;
    }
    await store.saveDepartments(departments.filter((d) => d.id !== req.params.id));
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      actorRole: 'admin',
      action: 'department.deleted',
      targetType: 'department',
      targetId: target.id,
      details: `Deleted department ${target.name}`,
      ip: req.clientIp || '0.0.0.0',
    });
    res.json({ok: true});
  });

  // ---------------------------------------------------------------------------
  // Attendance Management, Corrections & Export
  // ---------------------------------------------------------------------------
  router.get('/admin/attendance', requireAdmin, async (req, res) => {
    try {
      const store = getStorage();
      const [attendance, corrections, company] = await Promise.all([
        store.getAttendance(),
        store.getCorrections(),
        store.getCompany(),
      ]);

      const search = String(req.query.search || '').trim().toLowerCase();
      const department = String(req.query.department || '').trim();
      const date = String(req.query.date || '').trim();
      const month = String(req.query.month || '').trim();
      const status = String(req.query.status || '').trim();
      const employeeInternalId = String(req.query.employeeId || '').trim();

      const filtered = attendance
        .filter((r) => {
          if (search) {
            const matches =
              r.employeeName.toLowerCase().includes(search) ||
              r.employeeId.toLowerCase().includes(search);
            if (!matches) return false;
          }
          if (department && r.department !== department) return false;
          if (date && r.workDate !== date) return false;
          if (month && !r.workDate.startsWith(month)) return false;
          if (status && r.status !== status) return false;
          if (employeeInternalId && r.employeeInternalId !== employeeInternalId) return false;
          return true;
        })
        .sort((a, b) => (b.checkInTime || b.workDate).localeCompare(a.checkInTime || a.workDate));

      res.json({
        timezone: company?.timezone || 'UTC',
        records: filtered,
        corrections: corrections.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      });
    } catch {
      res.status(500).json({error: 'Unable to load attendance records.'});
    }
  });

  const manualAttendanceSchema = z.object({
    employeeInternalId: z.string().min(1),
    workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    checkInTime: z.string().nullable().optional(),
    checkOutTime: z.string().nullable().optional(),
    isLate: z.boolean().optional().default(false),
    isEarlyCheckout: z.boolean().optional().default(false),
    notes: z.string().max(400).optional().default(''),
  });

  router.post('/admin/attendance', requireAdmin, async (req, res) => {
    try {
      const parsed = manualAttendanceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid manual attendance fields.'});
        return;
      }
      const store = getStorage();
      const [employees, attendance, settings] = await Promise.all([
        store.getEmployees(),
        store.getAttendance(),
        store.getSettings(),
      ]);

      const emp = employees.find((e) => e.id === parsed.data.employeeInternalId);
      if (!emp) {
        res.status(404).json({error: 'Employee not found.'});
        return;
      }

      const checkInIso = parsed.data.checkInTime ? new Date(parsed.data.checkInTime).toISOString() : null;
      const checkOutIso = parsed.data.checkOutTime ? new Date(parsed.data.checkOutTime).toISOString() : null;
      const workingHours =
        checkInIso && checkOutIso
          ? Math.max(0, Math.round(((new Date(checkOutIso).getTime() - new Date(checkInIso).getTime()) / 3_600_000) * 100) / 100)
          : 0;

      const sameDayCount = attendance.filter(
        (r) => r.employeeInternalId === emp.id && r.workDate === parsed.data.workDate,
      ).length;

      const now = new Date().toISOString();
      const record: AttendanceRecord = {
        id: crypto.randomUUID(),
        employeeInternalId: emp.id,
        employeeId: emp.employeeId,
        employeeName: emp.fullName,
        department: emp.department,
        workDate: parsed.data.workDate,
        sessionNumber: sameDayCount + 1,
        checkInTime: checkInIso,
        checkOutTime: checkOutIso,
        checkInIp: 'admin-entry',
        checkOutIp: checkOutIso ? 'admin-entry' : '',
        workingHours,
        isLate: parsed.data.isLate,
        lateMinutes: 0,
        isEarlyCheckout: parsed.data.isEarlyCheckout,
        earlyMinutes: 0,
        status: 'present',
        source: 'admin_manual',
        notes: sanitizeText(parsed.data.notes, 400),
        createdAt: now,
        updatedAt: now,
      };
      record.status = deriveAttendanceStatus(record, settings);

      await store.saveAttendance([record, ...attendance]);
      await recordAuditLog({
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        actorRole: 'admin',
        action: 'attendance.manual_added',
        targetType: 'attendance',
        targetId: record.id,
        details: `Added record for ${emp.employeeId} on ${record.workDate}. ${record.notes}`,
        ip: req.clientIp || '0.0.0.0',
      });

      res.status(201).json({record});
    } catch {
      res.status(500).json({error: 'Unable to add attendance record.'});
    }
  });

  router.put('/admin/attendance/:id', requireAdmin, async (req, res) => {
    try {
      const store = getStorage();
      const [attendance, settings] = await Promise.all([
        store.getAttendance(),
        store.getSettings(),
      ]);
      const idx = attendance.findIndex((r) => r.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({error: 'Attendance record not found.'});
        return;
      }

      const prev = attendance[idx];
      const checkInIso =
        req.body.checkInTime === undefined
          ? prev.checkInTime
          : req.body.checkInTime
            ? new Date(req.body.checkInTime).toISOString()
            : null;
      const checkOutIso =
        req.body.checkOutTime === undefined
          ? prev.checkOutTime
          : req.body.checkOutTime
            ? new Date(req.body.checkOutTime).toISOString()
            : null;
      const workingHours =
        checkInIso && checkOutIso
          ? Math.max(0, Math.round(((new Date(checkOutIso).getTime() - new Date(checkInIso).getTime()) / 3_600_000) * 100) / 100)
          : 0;

      const updated: AttendanceRecord = {
        ...prev,
        checkInTime: checkInIso,
        checkOutTime: checkOutIso,
        workingHours,
        isLate: typeof req.body.isLate === 'boolean' ? req.body.isLate : prev.isLate,
        isEarlyCheckout:
          typeof req.body.isEarlyCheckout === 'boolean'
            ? req.body.isEarlyCheckout
            : prev.isEarlyCheckout,
        notes:
          typeof req.body.notes === 'string'
            ? sanitizeText(req.body.notes, 400)
            : prev.notes,
        source: 'admin_corrected',
        updatedAt: new Date().toISOString(),
      };
      updated.status = deriveAttendanceStatus(updated, settings);

      attendance[idx] = updated;
      await store.saveAttendance(attendance);

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        actorRole: 'admin',
        action: 'attendance.corrected',
        targetType: 'attendance',
        targetId: updated.id,
        details: `Corrected ${updated.employeeId} (${updated.workDate}). Hours: ${prev.workingHours} -> ${updated.workingHours}. Note: ${updated.notes}`,
        ip: req.clientIp || '0.0.0.0',
      });

      res.json({record: updated});
    } catch {
      res.status(500).json({error: 'Unable to update attendance record.'});
    }
  });

  router.put('/admin/corrections/:id', requireAdmin, async (req, res) => {
    try {
      const parsed = z
        .object({
          decision: z.enum(['approved', 'rejected']),
          adminNote: z.string().max(400).optional().default(''),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid decision payload.'});
        return;
      }

      const store = getStorage();
      const corrections = await store.getCorrections();
      const idx = corrections.findIndex((c) => c.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({error: 'Correction request not found.'});
        return;
      }

      const updated: CorrectionRequest = {
        ...corrections[idx],
        status: parsed.data.decision,
        adminNote: sanitizeText(parsed.data.adminNote, 400),
        reviewedBy: req.auth!.name,
        reviewedAt: new Date().toISOString(),
      };
      corrections[idx] = updated;
      await store.saveCorrections(corrections);

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        actorRole: 'admin',
        action: `correction.${parsed.data.decision}`,
        targetType: 'correction',
        targetId: updated.id,
        details: `${parsed.data.decision} correction request for ${updated.employeeId} on ${updated.workDate}`,
        ip: req.clientIp || '0.0.0.0',
      });

      res.json({correction: updated});
    } catch {
      res.status(500).json({error: 'Unable to review correction request.'});
    }
  });

  router.get('/admin/reports', requireAdmin, async (req, res) => {
    try {
      const store = getStorage();
      const [employees, attendance, company] = await Promise.all([
        store.getEmployees(),
        store.getAttendance(),
        store.getCompany(),
      ]);
      const tz = company?.timezone || 'UTC';
      const defaultMonth = getZonedDateTime(new Date(), tz).date.slice(0, 7);
      const month = String(req.query.month || defaultMonth).trim();

      const monthRecords = attendance.filter((r) => r.workDate.startsWith(month));
      const report = employees.map((emp) => {
        const recs = monthRecords.filter((r) => r.employeeInternalId === emp.id);
        const daysPresent = new Set(recs.filter((r) => r.checkInTime).map((r) => r.workDate)).size;
        const totalHours = Math.round(recs.reduce((s, r) => s + (r.workingHours || 0), 0) * 100) / 100;
        const lateDays = recs.filter((r) => r.isLate).length;
        const earlyCheckouts = recs.filter((r) => r.isEarlyCheckout).length;
        return {
          id: emp.id,
          employeeId: emp.employeeId,
          fullName: emp.fullName,
          department: emp.department,
          designation: emp.designation,
          employmentStatus: emp.employmentStatus,
          daysPresent,
          totalHours,
          averageHours: daysPresent > 0 ? Math.round((totalHours / daysPresent) * 100) / 100 : 0,
          lateDays,
          earlyCheckouts,
        };
      });

      res.json({month, timezone: tz, report});
    } catch {
      res.status(500).json({error: 'Unable to generate attendance report.'});
    }
  });

  router.get('/admin/attendance/export', requireAdmin, async (req, res) => {
    try {
      const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
      const month = String(req.query.month || '').trim();
      const department = String(req.query.department || '').trim();

      const store = getStorage();
      const [attendance, company] = await Promise.all([
        store.getAttendance(),
        store.getCompany(),
      ]);
      const tz = company?.timezone || 'UTC';

      const rows = attendance
        .filter((r) => {
          if (month && !r.workDate.startsWith(month)) return false;
          if (department && r.department !== department) return false;
          return true;
        })
        .sort((a, b) => b.workDate.localeCompare(a.workDate));

      if (format === 'csv') {
        const headers = [
          'Employee ID',
          'Employee Name',
          'Department',
          'Work Date',
          'Check-in Time',
          'Check-out Time',
          'Working Hours',
          'Status',
          'Late Minutes',
          'Early Checkout Minutes',
          'Check-in IP',
          'Check-out IP',
          'Source',
          'Notes',
        ];
        const lines = [
          headers.map(csvEscape).join(','),
          ...rows.map((r) =>
            [
              r.employeeId,
              r.employeeName,
              r.department,
              r.workDate,
              formatUtcForTimezone(r.checkInTime, tz),
              formatUtcForTimezone(r.checkOutTime, tz),
              r.workingHours.toFixed(2),
              r.status,
              r.lateMinutes,
              r.earlyMinutes,
              r.checkInIp,
              r.checkOutIp,
              r.source,
              r.notes,
            ]
              .map(csvEscape)
              .join(','),
          ),
        ];
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="attendance-${month || 'all'}.csv"`,
        );
        res.send(lines.join('\n'));
        return;
      }

      const workbook = new ExcelJS.Workbook();
      workbook.creator = company?.name || 'TimeMark';
      const sheet = workbook.addWorksheet('Attendance');
      sheet.columns = [
        {header: 'Employee ID', key: 'employeeId', width: 14},
        {header: 'Employee Name', key: 'employeeName', width: 24},
        {header: 'Department', key: 'department', width: 18},
        {header: 'Work Date', key: 'workDate', width: 14},
        {header: 'Check-in Time', key: 'checkIn', width: 16},
        {header: 'Check-out Time', key: 'checkOut', width: 16},
        {header: 'Working Hours', key: 'hours', width: 14},
        {header: 'Status', key: 'status', width: 16},
        {header: 'Late (min)', key: 'late', width: 12},
        {header: 'Early (min)', key: 'early', width: 12},
        {header: 'Check-in IP', key: 'checkInIp', width: 18},
        {header: 'Check-out IP', key: 'checkOutIp', width: 18},
        {header: 'Notes', key: 'notes', width: 28},
      ];
      sheet.getRow(1).font = {bold: true, color: {argb: 'FFFFFFFF'}};
      sheet.getRow(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: {argb: 'FF0F172A'},
      };
      for (const r of rows) {
        sheet.addRow({
          employeeId: r.employeeId,
          employeeName: r.employeeName,
          department: r.department,
          workDate: r.workDate,
          checkIn: formatUtcForTimezone(r.checkInTime, tz),
          checkOut: formatUtcForTimezone(r.checkOutTime, tz),
          hours: r.workingHours,
          status: r.status,
          late: r.lateMinutes,
          early: r.earlyMinutes,
          checkInIp: r.checkInIp,
          checkOutIp: r.checkOutIp,
          notes: r.notes,
        });
      }

      const buf = await workbook.xlsx.writeBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="attendance-${month || 'all'}.xlsx"`,
      );
      res.send(Buffer.from(buf));
    } catch (err) {
      console.error('[Export error]', err);
      res.status(500).json({error: 'Unable to export attendance report.'});
    }
  });

  // ---------------------------------------------------------------------------
  // Settings, Company, IP Restrictions, Database, Backup/Restore, Audit Logs
  // ---------------------------------------------------------------------------
  router.get('/admin/settings', requireAdmin, async (req, res) => {
    const store = getStorage();
    const [company, settings, status] = await Promise.all([
      store.getCompany(),
      store.getSettings(),
      store.getStatus(),
    ]);
    res.json({
      company,
      settings: publicSettings(settings),
      storageStatus: status,
      detectedClientIp: req.clientIp,
    });
  });

  router.put('/admin/company', requireAdmin, async (req, res) => {
    try {
      const parsed = z
        .object({
          name: z.string().min(2).max(120),
          logo: z.string().max(2_200_000).optional(),
          email: z.string().email().max(160),
          phone: z.string().max(40).optional().default(''),
          address: z.string().max(300).optional().default(''),
          timezone: z.string().min(1).max(80),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid company settings.'});
        return;
      }
      if (!isValidTimezone(parsed.data.timezone)) {
        res.status(400).json({error: 'Invalid timezone selected.'});
        return;
      }
      if (parsed.data.logo !== undefined && !isValidImageDataUrl(parsed.data.logo)) {
        res.status(400).json({error: 'Logo must be PNG, JPG, or WebP under 1.5MB.'});
        return;
      }
      const store = getStorage();
      const existing = await store.getCompany();
      const now = new Date().toISOString();
      const company: CompanyInfo = {
        id: existing?.id || 'company-primary',
        name: sanitizeText(parsed.data.name, 120),
        logo: parsed.data.logo !== undefined ? parsed.data.logo : existing?.logo || '',
        email: parsed.data.email.trim().toLowerCase(),
        phone: sanitizeText(parsed.data.phone, 40),
        address: sanitizeText(parsed.data.address, 300),
        timezone: parsed.data.timezone,
        setupCompleted: true,
        setupCompletedAt: existing?.setupCompletedAt || now,
        updatedAt: now,
      };
      await store.saveCompany(company);
      await recordAuditLog({
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        actorRole: 'admin',
        action: 'settings.company_updated',
        targetType: 'company',
        targetId: company.id,
        details: `Updated company profile (${company.name}, ${company.timezone})`,
        ip: req.clientIp || '0.0.0.0',
      });
      res.json({company});
    } catch {
      res.status(500).json({error: 'Unable to update company settings.'});
    }
  });

  router.put('/admin/settings/attendance', requireAdmin, async (req, res) => {
    try {
      const parsed = z
        .object({
          workingDays: z.array(z.number().int().min(0).max(6)).min(1),
          officeOpeningTime: z.string().regex(/^\d{2}:\d{2}$/),
          officeClosingTime: z.string().regex(/^\d{2}:\d{2}$/),
          allowedCheckInStart: z.string().regex(/^\d{2}:\d{2}$/),
          lateGraceMinutes: z.number().int().min(0).max(180),
          earlyCheckoutGraceMinutes: z.number().int().min(0).max(180),
          halfDayThresholdHours: z.number().min(0).max(12),
          allowMultipleSessions: z.boolean(),
          allowMidnightShift: z.boolean(),
          allowSelfRegistration: z.boolean(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid attendance rules.'});
        return;
      }
      const store = getStorage();
      const existing = await store.getSettings();
      const updated: AppSettings = {
        ...existing,
        ...parsed.data,
        workingDays: Array.from(new Set(parsed.data.workingDays)).sort(),
        updatedAt: new Date().toISOString(),
      };
      await store.saveSettings(updated);
      await recordAuditLog({
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        actorRole: 'admin',
        action: 'settings.attendance_updated',
        targetType: 'settings',
        targetId: updated.id,
        details: `Updated attendance rules (${updated.officeOpeningTime}–${updated.officeClosingTime}, grace ${updated.lateGraceMinutes}m)`,
        ip: req.clientIp || '0.0.0.0',
      });
      res.json({settings: publicSettings(updated)});
    } catch {
      res.status(500).json({error: 'Unable to update attendance settings.'});
    }
  });

  router.put('/admin/settings/ip', requireAdmin, async (req, res) => {
    try {
      const parsed = z
        .object({
          ipRestrictionEnabled: z.boolean(),
          allowRemoteAttendance: z.boolean(),
          allowedIps: z.array(z.string()),
          allowedCidrs: z.array(z.string()),
          officeLocations: z.array(
            z.object({
              id: z.string(),
              name: z.string().min(1).max(100),
              address: z.string().max(240),
              ips: z.array(z.string()),
            }),
          ),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid IP restriction configuration.'});
        return;
      }

      const cleanIps = parsed.data.allowedIps.map((s) => s.trim()).filter(Boolean);
      const cleanCidrs = parsed.data.allowedCidrs.map((s) => s.trim()).filter(Boolean);
      for (const rule of [...cleanIps, ...cleanCidrs]) {
        if (!isValidIpOrCidr(rule)) {
          res.status(400).json({error: `Invalid IP address or CIDR range: ${rule}`});
          return;
        }
      }
      for (const loc of parsed.data.officeLocations) {
        for (const rule of loc.ips.map((s) => s.trim()).filter(Boolean)) {
          if (!isValidIpOrCidr(rule)) {
            res.status(400).json({error: `Invalid IP/CIDR in location "${loc.name}": ${rule}`});
            return;
          }
        }
      }

      const store = getStorage();
      const existing = await store.getSettings();
      const updated: AppSettings = {
        ...existing,
        ipRestrictionEnabled: parsed.data.ipRestrictionEnabled,
        allowRemoteAttendance: parsed.data.allowRemoteAttendance,
        allowedIps: cleanIps,
        allowedCidrs: cleanCidrs,
        officeLocations: parsed.data.officeLocations.map((loc) => ({
          id: loc.id || crypto.randomUUID(),
          name: sanitizeText(loc.name, 100),
          address: sanitizeText(loc.address, 240),
          ips: loc.ips.map((s) => s.trim()).filter(Boolean),
        })),
        updatedAt: new Date().toISOString(),
      };
      await store.saveSettings(updated);
      await recordAuditLog({
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        actorRole: 'admin',
        action: 'settings.ip_updated',
        targetType: 'settings',
        targetId: updated.id,
        details: `IP restrictions ${updated.ipRestrictionEnabled ? 'enabled' : 'disabled'} (${cleanIps.length} IPs, ${cleanCidrs.length} CIDRs, ${updated.officeLocations.length} offices)`,
        ip: req.clientIp || '0.0.0.0',
      });
      res.json({settings: publicSettings(updated)});
    } catch {
      res.status(500).json({error: 'Unable to save IP restrictions.'});
    }
  });

  // Database & Google Sheets configuration
  router.post('/admin/settings/sheets/test', requireAdmin, async (req, res) => {
    try {
      const store = getStorage();
      const existing = await store.getSettings();
      const serviceAccountEmail = String(
        req.body.serviceAccountEmail || existing.googleSheets.serviceAccountEmail || process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '',
      ).trim();
      const spreadsheetId = extractSpreadsheetId(
        String(
          req.body.spreadsheetId ||
            req.body.spreadsheetUrl ||
            existing.googleSheets.spreadsheetId ||
            process.env.GOOGLE_SHEETS_SPREADSHEET_ID ||
            '',
        ),
      );

      let privateKey = String(req.body.privateKey || '').trim();
      if (!privateKey && existing.googleSheets.privateKeyEncrypted) {
        privateKey = decryptSecret(existing.googleSheets.privateKeyEncrypted);
      }
      if (!privateKey) {
        privateKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || '';
      }

      if (!serviceAccountEmail || !privateKey || !spreadsheetId) {
        res.status(400).json({
          error: 'Provide Service Account Email, Private Key, and Spreadsheet ID/URL to test the connection.',
        });
        return;
      }

      const worksheets = {
        ...existing.googleSheets.worksheets,
        ...(req.body.worksheets || {}),
      };

      const result = await verifyAndBootstrapSpreadsheet({
        serviceAccountEmail,
        privateKey: privateKey.replace(/\\n/g, '\n'),
        spreadsheetId,
        worksheets,
      });

      res.json({
        ok: true,
        message: `Connected to "${result.title}".${result.createdSheets.length > 0 ? ` Created worksheets: ${result.createdSheets.join(', ')}.` : ''}`,
        title: result.title,
        createdSheets: result.createdSheets,
        allSheets: result.allSheets,
      });
    } catch (err) {
      res.status(400).json({error: (err as Error).message || 'Google Sheets verification failed.'});
    }
  });

  router.post('/admin/settings/mysql/test', requireAdmin, async (req, res) => {
    let probe: ReturnType<typeof createMySqlStorageAdapterForSettings> | null = null;
    try {
      const store = getStorage();
      const existing = await store.getSettings();
      const {mysql} = mergeMySqlSettings(existing, req.body || {});
      probe = createMySqlStorageAdapterForSettings({...existing, mysql});
      await probe.init();
      const status = await probe.getStatus();
      await probe.close();
      probe = null;
      res.json({
        ok: status.healthy,
        message: status.message,
        database: status.mysqlDatabase,
      });
    } catch (err) {
      if (probe) {
        try {
          await probe.close();
        } catch {
          // Ignore cleanup failure on a failed probe.
        }
      }
      res.status(400).json({error: (err as Error).message || 'MySQL verification failed.'});
    }
  });

  router.put('/admin/settings/database', requireAdmin, async (req, res) => {
    try {
      const store = getStorage();
      const existing = await store.getSettings();
      const requestedProvider = req.body.storageProvider;
      if (!['file', 'google_sheets', 'mysql'].includes(requestedProvider)) {
        res.status(400).json({error: 'Choose a supported storage provider.'});
        return;
      }
      const provider = requestedProvider as AppSettings['storageProvider'];

      const newPrivateKeyRaw = typeof req.body.privateKey === 'string' ? req.body.privateKey.trim() : '';
      const privateKeyEncrypted = newPrivateKeyRaw
        ? encryptSecret(newPrivateKeyRaw)
        : existing.googleSheets.privateKeyEncrypted;

      const spreadsheetId = extractSpreadsheetId(
        String(req.body.spreadsheetId ?? existing.googleSheets.spreadsheetId ?? ''),
      );

      const mysqlUpdate = mergeMySqlSettings(existing, req.body || {});

      const updated: AppSettings = {
        ...existing,
        storageProvider: provider,
        googleSheets: {
          serviceAccountEmail: sanitizeText(
            String(req.body.serviceAccountEmail ?? existing.googleSheets.serviceAccountEmail ?? ''),
            180,
          ),
          privateKeyEncrypted,
          spreadsheetId,
          spreadsheetUrl: sanitizeText(
            String(req.body.spreadsheetUrl ?? existing.googleSheets.spreadsheetUrl ?? ''),
            300,
          ),
          worksheets: {
            ...existing.googleSheets.worksheets,
            ...(req.body.worksheets || {}),
          },
        },
        mysql: mysqlUpdate.mysql,
        updatedAt: new Date().toISOString(),
      };

      const providerChanged = existing.storageProvider !== provider;
      const mysqlChanged =
        provider === 'mysql' &&
        (existing.mysql?.host !== updated.mysql.host ||
          existing.mysql?.port !== updated.mysql.port ||
          existing.mysql?.user !== updated.mysql.user ||
          existing.mysql?.database !== updated.mysql.database ||
          existing.mysql?.ssl !== updated.mysql.ssl ||
          mysqlUpdate.passwordUpdated);
      const googleChanged =
        provider === 'google_sheets' &&
        (existing.googleSheets.serviceAccountEmail !== updated.googleSheets.serviceAccountEmail ||
          existing.googleSheets.spreadsheetId !== updated.googleSheets.spreadsheetId ||
          existing.googleSheets.spreadsheetUrl !== updated.googleSheets.spreadsheetUrl ||
          existing.googleSheets.privateKeyEncrypted !== updated.googleSheets.privateKeyEncrypted);
      const migrateData =
        providerChanged || mysqlChanged || googleChanged || Boolean(req.body.migrateData);

      const nextStore = await switchActiveStorage(updated, migrateData);
      const status = await nextStore.getStatus();

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        actorRole: 'admin',
        action: 'settings.storage_switched',
        targetType: 'settings',
        targetId: updated.id,
        details: `Active storage provider set to ${provider}${migrateData ? ' with full data migration' : ''}`,
        ip: req.clientIp || '0.0.0.0',
      });

      res.json({
        settings: publicSettings(updated),
        storageStatus: status,
        migrated: migrateData,
      });
    } catch (err) {
      res.status(400).json({error: (err as Error).message || 'Unable to switch storage provider.'});
    }
  });

  router.get('/admin/backup', requireAdmin, async (req, res) => {
    try {
      const store = getStorage();
      const backup = await store.exportBackup();
      await recordAuditLog({
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        actorRole: 'admin',
        action: 'storage.backup_exported',
        targetType: 'storage',
        targetId: store.provider,
        details: `Exported verified backup (${backup.data.attendance.length} attendance records)`,
        ip: req.clientIp || '0.0.0.0',
      });
      res.setHeader('Content-Type', 'application/json');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="timemark-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      );
      res.send(JSON.stringify(backup, null, 2));
    } catch {
      res.status(500).json({error: 'Unable to export backup.'});
    }
  });

  router.post('/admin/restore', requireAdmin, async (req, res) => {
    try {
      const store = getStorage();
      await store.importBackup(req.body);
      await recordAuditLog({
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        actorRole: 'admin',
        action: 'storage.backup_restored',
        targetType: 'storage',
        targetId: store.provider,
        details: 'Restored verified backup archive',
        ip: req.clientIp || '0.0.0.0',
      });
      res.json({ok: true, message: 'Backup verified and restored successfully.'});
    } catch (err) {
      res.status(400).json({error: (err as Error).message || 'Backup restore failed.'});
    }
  });

  router.get('/admin/audit-logs', requireAdmin, async (_req, res) => {
    const store = getStorage();
    const logs = await store.getAuditLogs();
    res.json({logs: logs.slice(0, 300)});
  });

  router.put('/admin/profile', requireAdmin, async (req, res) => {
    try {
      const parsed = z
        .object({
          fullName: z.string().min(2).max(120),
          email: z.string().email().max(160),
          phone: z.string().max(40).optional().default(''),
          avatar: z.string().max(2_200_000).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid profile fields.'});
        return;
      }
      if (parsed.data.avatar !== undefined && !isValidImageDataUrl(parsed.data.avatar)) {
        res.status(400).json({error: 'Avatar must be PNG, JPG, or WebP under 1.5MB.'});
        return;
      }
      const store = getStorage();
      const admins = await store.getAdmins();
      const idx = admins.findIndex((a) => a.id === req.auth!.userId);
      if (idx === -1) {
        res.status(404).json({error: 'Admin profile not found.'});
        return;
      }
      const updated: AdminUser = {
        ...admins[idx],
        fullName: sanitizeText(parsed.data.fullName, 120),
        email: parsed.data.email.trim().toLowerCase(),
        phone: sanitizeText(parsed.data.phone, 40),
        avatar: parsed.data.avatar !== undefined ? parsed.data.avatar : admins[idx].avatar,
        updatedAt: new Date().toISOString(),
      };
      admins[idx] = updated;
      await store.saveAdmins(admins);
      res.json({user: publicAdmin(updated)});
    } catch {
      res.status(500).json({error: 'Unable to update admin profile.'});
    }
  });

  return router;
}
