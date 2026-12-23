import type {AppSettings, AttendanceRecord, AttendanceStatus} from './types.ts';

export interface ZonedDateTime {
  date: string; // YYYY-MM-DD
  time: string; // HH:mm:ss
  hhmm: string; // HH:mm
  minutesOfDay: number;
  dayOfWeek: number; // 0=Sun..6=Sat
}

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, {timeZone: tz});
    return true;
  } catch {
    return false;
  }
}

export function getZonedDateTime(utcDate: Date, timeZone: string): ZonedDateTime {
  const safeTz = isValidTimezone(timeZone) ? timeZone : 'UTC';
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  });
  const parts = formatter.formatToParts(utcDate);
  const map: Record<string, string> = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  const date = `${map.year}-${map.month}-${map.day}`;
  const time = `${hour}:${map.minute}:${map.second}`;
  const hhmm = `${hour}:${map.minute}`;
  const minutesOfDay = parseInt(hour, 10) * 60 + parseInt(map.minute, 10);
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    date,
    time,
    hhmm,
    minutesOfDay,
    dayOfWeek: weekdayMap[map.weekday] ?? utcDate.getUTCDay(),
  };
}

export function parseHHMM(value: string): number {
  const [h, m] = value.split(':').map((n) => parseInt(n, 10));
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

export function addDaysToDateString(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Determine the logical shift work date in the company timezone.
 * Handles midnight/overnight shifts when officeClosingTime < officeOpeningTime.
 */
export function resolveWorkDate(
  utcDate: Date,
  timeZone: string,
  settings: AppSettings,
): string {
  const zoned = getZonedDateTime(utcDate, timeZone);
  const openMin = parseHHMM(settings.officeOpeningTime);
  const closeMin = parseHHMM(settings.officeClosingTime);
  const isOvernight = settings.allowMidnightShift && closeMin <= openMin;

  if (isOvernight) {
    // Give 2 hours buffer after closing time so post-midnight check-outs & late arrivals map to previous shift day
    const closeBuffer = (closeMin + 120) % 1440;
    if (zoned.minutesOfDay <= closeBuffer) {
      return addDaysToDateString(zoned.date, -1);
    }
  }
  return zoned.date;
}

export function evaluateCheckIn(
  utcNow: Date,
  timeZone: string,
  settings: AppSettings,
): {isLate: boolean; lateMinutes: number; allowed: boolean; reason?: string} {
  const zoned = getZonedDateTime(utcNow, timeZone);
  const openMin = parseHHMM(settings.officeOpeningTime);
  const closeMin = parseHHMM(settings.officeClosingTime);
  const startMin = parseHHMM(settings.allowedCheckInStart);
  const isOvernight = settings.allowMidnightShift && closeMin <= openMin;

  let currentRel = zoned.minutesOfDay;
  if (isOvernight && zoned.minutesOfDay <= closeMin + 120) {
    currentRel += 1440;
  }

  const allowed =
    !settings.allowedCheckInStart ||
    settings.allowedCheckInStart === '00:00' ||
    isOvernight
      ? true
      : zoned.minutesOfDay >= startMin;

  if (!allowed) {
    return {
      isLate: false,
      lateMinutes: 0,
      allowed: false,
      reason: `Check-in opens at ${settings.allowedCheckInStart} (${timeZone}).`,
    };
  }

  const lateThreshold = openMin + settings.lateGraceMinutes;
  if (currentRel > lateThreshold) {
    return {
      isLate: true,
      lateMinutes: Math.max(0, currentRel - openMin),
      allowed: true,
    };
  }

  return {isLate: false, lateMinutes: 0, allowed: true};
}

export function evaluateCheckOut(
  checkInUtcIso: string,
  checkOutUtc: Date,
  timeZone: string,
  settings: AppSettings,
): {
  workingHours: number;
  isEarlyCheckout: boolean;
  earlyMinutes: number;
} {
  const checkInDate = new Date(checkInUtcIso);
  const diffMs = Math.max(0, checkOutUtc.getTime() - checkInDate.getTime());
  const workingHours = Math.round((diffMs / 3_600_000) * 100) / 100;

  const zoned = getZonedDateTime(checkOutUtc, timeZone);
  const openMin = parseHHMM(settings.officeOpeningTime);
  const closeMin = parseHHMM(settings.officeClosingTime);
  const isOvernight = settings.allowMidnightShift && closeMin <= openMin;

  let targetClose = closeMin;
  let currentRel = zoned.minutesOfDay;
  if (isOvernight) {
    targetClose = closeMin + 1440;
    if (zoned.minutesOfDay < openMin - 60) {
      currentRel = zoned.minutesOfDay + 1440;
    }
  }

  const earlyThreshold = targetClose - settings.earlyCheckoutGraceMinutes;
  if (currentRel < earlyThreshold) {
    return {
      workingHours,
      isEarlyCheckout: true,
      earlyMinutes: Math.max(0, targetClose - currentRel),
    };
  }
  return {workingHours, isEarlyCheckout: false, earlyMinutes: 0};
}

export function deriveAttendanceStatus(
  record: Pick<
    AttendanceRecord,
    'checkInTime' | 'checkOutTime' | 'isLate' | 'isEarlyCheckout' | 'workingHours'
  >,
  settings: AppSettings,
): AttendanceStatus {
  if (!record.checkInTime) return 'absent';
  if (!record.checkOutTime) return record.isLate ? 'late' : 'checked_in';
  if (
    settings.halfDayThresholdHours > 0 &&
    record.workingHours < settings.halfDayThresholdHours
  ) {
    return 'half_day';
  }
  if (record.isLate && record.isEarlyCheckout) return 'late_and_early';
  if (record.isLate) return 'late';
  if (record.isEarlyCheckout) return 'early_checkout';
  return 'checked_out';
}

export function formatUtcForTimezone(iso: string | null, timeZone: string): string {
  if (!iso) return '—';
  const safeTz = isValidTimezone(timeZone) ? timeZone : 'UTC';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
