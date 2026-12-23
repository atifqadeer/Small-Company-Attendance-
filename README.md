# TimeMark — Company Employee Attendance Management System

A full-stack, installable Progressive Web App (PWA) for managing employees, tracking server-verified attendance, enforcing office IP/CIDR restrictions, and exporting workforce reports.

## Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Recharts, `vite-plugin-pwa`
- **Backend**: Express + TypeScript (`server.ts`, `server/`)
- **Storage Adapters**:
  1. **TXT/JSON File Storage** (default for local development / persistent disk): Atomic writes with per-file promise locking in `./storage/*.txt` and SHA-256 backup/restore verification.
  2. **Google Sheets API v4** (recommended for serverless production): Automatically creates and syncs `Company`, `Admins`, `Employees`, `Departments`, `Attendance`, `Corrections`, `Settings`, `Sessions`, and `Audit Logs` worksheets.
  3. **MySQL**: Durable SQL storage with automatic database and `timemark_storage` table creation.
- **Storage Switching & Migration**: Choose TXT/JSON, Google Sheets, or MySQL in **Admin Dashboard → Database Settings**. Switching providers automatically migrates all records (company, admins, employees, departments, attendance, corrections, settings, and audit logs) into the selected storage while keeping active sessions signed in.
- **Security**: `bcryptjs` password hashing, AES-256-GCM encryption for stored Google private keys and MySQL passwords, HTTP-only secure partitioned session cookies + in-memory Bearer token support, trusted proxy IP extraction, IP/CIDR matching via `ipaddr.js`, login lockout rate limiting, CSRF origin verification, CSV formula-injection neutralization, and complete audit logging.

## Quick Start (Local Development)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy environment configuration:
   ```bash
   cp .env.example .env
   ```
3. Start the full-stack server on port 3000:
   ```bash
   npm run dev
   ```
4. Open the application in your browser. On first launch, the **Company Setup Wizard** runs automatically to collect company details, timezone, schedule rules, and create the initial administrator account. No default credentials are ever seeded.

## Google Sheets Setup (Production / Serverless)

1. Create a Google Cloud Project and enable the **Google Sheets API**.
2. Create a Service Account and generate a JSON key.
3. Create a blank Google Spreadsheet and **share it** with the Service Account email address as **Editor**.
4. Configure credentials either via environment variables (recommended):
   - `STORAGE_PROVIDER="google_sheets"`
   - `GOOGLE_SERVICE_ACCOUNT_EMAIL`
   - `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`
   - `GOOGLE_SHEETS_SPREADSHEET_ID`
   - `CREDENTIALS_ENCRYPTION_KEY` (32+ random characters)
   - `SESSION_SECRET` (32+ random characters)
5. Or open **Admin Dashboard → Database Settings**, enter your Service Account email, Private Key, and Spreadsheet ID/URL, click **Verify Credentials & Bootstrap Sheets**, and activate Google Sheets storage.

## MySQL Setup

MySQL can be configured from the UI or with environment variables:

1. Open **Admin Dashboard → Database Settings** and select **MySQL**.
2. Enter the host, port, database name, username, password, and optionally enable SSL/TLS.
3. Click **Verify Connection & Create Database**. If the database does not exist, TimeMark creates it (utf8mb4) and creates the `timemark_storage` table automatically. The MySQL user needs `CREATE DATABASE` privilege for a missing database, `CREATE` privilege to create the table on first run, plus normal read/write privileges (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) on the database.
4. Click **Save & Activate Storage**. All existing records are copied into MySQL and the active provider is switched.

Environment variables (recommended for Vercel/serverless where local files are ephemeral):

- `STORAGE_PROVIDER="mysql"`
- `MYSQL_URL` (for example `mysql://user:password@host:3306/timemark_attendance` or `mysqls://...`) **or** `MYSQL_HOST`, `MYSQL_PORT` (default `3306`), `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`. If both are set, `MYSQL_URL` takes precedence.
- `MYSQL_SSL="true"` (optional — use for TLS-only providers; `mysqls://` URLs and `?ssl-mode=REQUIRED` also enable SSL)
- `MYSQL_CONNECTION_LIMIT` (optional, default `5`, valid range `1`–`20`)
- `CREDENTIALS_ENCRYPTION_KEY` (32+ random characters, required for saved UI passwords to survive server restarts)
- `SESSION_SECRET` (32+ random characters; also used as a fallback encryption key if `CREDENTIALS_ENCRYPTION_KEY` is unset)

Database name rules: 1–64 characters using only letters, numbers, underscores, dollar signs, or hyphens.

## Deploying to Vercel

This project includes `vercel.json` and the serverless API handler at `api/index.ts`:

- Frontend static build (`dist/`) is served directly by Vercel CDN, including PWA assets (`/sw.js`, `/manifest.webmanifest`, icons, and `/offline.html`).
- All `/api/*` requests are routed to the Express serverless function in `api/index.ts` (sharing `server/app.ts` with local development).
- Serverless storage initializes from environment configuration on cold start, before touching the read-only local filesystem:
  1. If `STORAGE_PROVIDER=mysql`, it connects using `MYSQL_URL` or the discrete `MYSQL_*` variables, creates the database (if missing) and `timemark_storage` table, and uses MySQL.
  2. Otherwise, if Google Sheets credentials are configured (or `STORAGE_PROVIDER=google_sheets`), it uses Google Sheets.
  3. If no remote backend initializes successfully, it falls back to temporary `/tmp/timemark-storage` (ephemeral, resets across cold starts) so the app stays reachable.

### Deploying with MySQL on Vercel

MySQL is the recommended durable option for Vercel deployments because serverless instances have ephemeral disks and `/tmp` data is lost between cold starts.

Prerequisites:

1. Provision a MySQL 8-compatible database that is reachable from Vercel over the public internet (managed providers such as PlanetScale, Aiven, Amazon RDS/Aurora, DigitalOcean, or your own server with a public endpoint). VPC-private or `localhost`-only databases cannot be reached from Vercel functions unless exposed through a public proxy/tunnel.
2. Ensure the database endpoint supports TLS (recommended — many hosted providers require it) and that your server's IP allowlist permits Vercel's dynamic outbound IPs, or use an SSL-enforced public endpoint.
3. Create a dedicated database user. TimeMark runs `CREATE DATABASE IF NOT EXISTS` when the database is missing and `CREATE TABLE IF NOT EXISTS` on first connection, so grant privileges accordingly:

   ```sql
   -- Option A: let TimeMark auto-create the database (needs CREATE on *.*)
   CREATE USER 'timemark'@'%' IDENTIFIED BY 'replace-with-strong-password';
   GRANT CREATE ON *.* TO 'timemark'@'%';
   GRANT SELECT, INSERT, UPDATE, DELETE ON `timemark_attendance`.* TO 'timemark'@'%';

   -- Option B: pre-create the database yourself (least privilege)
   CREATE DATABASE timemark_attendance CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE USER 'timemark'@'%' IDENTIFIED BY 'replace-with-strong-password';
   GRANT CREATE, SELECT, INSERT, UPDATE, DELETE ON `timemark_attendance`.* TO 'timemark'@'%';
   FLUSH PRIVILEGES;
   ```

   The database name must be 1–64 characters using only letters, numbers, underscores, dollar signs, or hyphens.

Steps:

1. Push this repository to GitHub and import it into Vercel.
2. Confirm Vercel settings (auto-detected from `vercel.json`):
   - **Framework Preset**: Vite
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Add these **Environment Variables** in Vercel Project Settings → Environment Variables (Production, Preview, and Development as needed):
   - `STORAGE_PROVIDER` = `mysql`
   - `MYSQL_URL` = `mysql://user:password@host:3306/timemark_attendance` (or use `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` separately)
   - `MYSQL_SSL` = `true` (required by most hosted MySQL providers; `mysqls://` URLs and `?ssl-mode=REQUIRED` also enable TLS)
   - `MYSQL_CONNECTION_LIMIT` = `5` (optional, range `1`–`20`)
   - `CREDENTIALS_ENCRYPTION_KEY` = random 32+ character string (keep stable across deployments)
   - `SESSION_SECRET` = random 32+ character string
   - `TRUSTED_PROXY_COUNT` = `1`
4. Deploy, then redeploy if you added or changed environment variables afterwards.
5. Open your Vercel URL and complete the **Company Setup Wizard**. All records persist in the `timemark_storage` table of your MySQL database.

Serverless notes:

- Each warm Vercel function instance keeps its own MySQL connection pool of up to `MYSQL_CONNECTION_LIMIT` connections (default `5`). Keep the limit low and make sure your MySQL provider's connection cap covers your expected concurrency, or connect through a pooler/proxy (for example, a MySQL protocol proxy) if your provider limits connections.
- Prefer environment-configured MySQL credentials over saving them in **Database Settings** in serverless deployments. If you do save them in the UI, the password is encrypted with `CREDENTIALS_ENCRYPTION_KEY`; changing or removing that key makes the stored password undecryptable and MySQL initialization will fall back to the ephemeral `/tmp` storage.
- To verify credentials before switching, use **Admin Dashboard → Database Settings → Verify Connection & Create Database**, or check the deployment logs for `[Storage]` messages. On failure the app logs the reason and falls back to Google Sheets (if configured) or `/tmp` storage.

### Deploying with Google Sheets on Vercel (alternative)

1. Push this repository to GitHub and import it into Vercel, confirming the Vite build settings above.
2. Add these **Environment Variables**:
   - `STORAGE_PROVIDER` = `google_sheets`
   - `GOOGLE_SERVICE_ACCOUNT_EMAIL` = your Google Service Account email
   - `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` = full PEM private key (keep `\\n` escapes)
   - `GOOGLE_SHEETS_SPREADSHEET_ID` = your spreadsheet ID (shared with the Service Account as Editor)
   - `CREDENTIALS_ENCRYPTION_KEY` = random 32+ character string
   - `SESSION_SECRET` = random 32+ character string
   - `TRUSTED_PROXY_COUNT` = `1`
3. Deploy (or redeploy after adding env vars).
4. Open your Vercel URL and complete the **Company Setup Wizard**. All records will persist in your Google Sheet.

## PWA Installation

TimeMark includes a complete Web App Manifest, Service Worker (with `NetworkOnly` policy for `/api/*` so attendance actions never confirm offline), 192×192 / 512×512 / maskable PNG icons, Apple touch icon, offline fallback page, and an in-app **Install App** button.
