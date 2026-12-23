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
3. Click **Verify Connection & Create Database**. If the database does not exist, TimeMark creates it (utf8mb4) and creates the `timemark_storage` table automatically. The MySQL user needs `CREATE DATABASE` privilege for a missing database, plus normal read/write privileges on the database.
4. Click **Save & Activate Storage**. All existing records are copied into MySQL and the active provider is switched.

Environment variables (useful for Vercel/serverless where local files are ephemeral):

- `STORAGE_PROVIDER="mysql"`
- `MYSQL_URL` (for example `mysql://user:password@host:3306/timemark_attendance`) **or** `MYSQL_HOST`, `MYSQL_PORT` (default `3306`), `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`
- `MYSQL_SSL="true"` (optional)
- `CREDENTIALS_ENCRYPTION_KEY` (32+ random characters, required for saved passwords to survive server restarts)

## Deploying to Vercel

This project includes `vercel.json` and the serverless API handler at `api/index.ts`:

- Frontend static build (`dist/`) is served directly by Vercel CDN, including PWA assets (`/sw.js`, `/manifest.webmanifest`, icons, and `/offline.html`).
- All `/api/*` requests are routed to the Express serverless function in `api/index.ts` (sharing `server/app.ts` with local development).
- Serverless storage reads environment-configured Google Sheets credentials **first** so it never attempts to write to a read-only filesystem on cold start. If Google Sheets is not configured yet, it falls back to temporary `/tmp/timemark-storage` (ephemeral, resets across cold starts) so the app stays reachable until you connect Google Sheets.

### Vercel Setup Steps

1. Push this repository to GitHub and import it into Vercel.
2. Confirm Vercel settings (auto-detected from `vercel.json`):
   - **Framework Preset**: Vite
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Add the following **Environment Variables** in Vercel Project Settings → Environment Variables:
   - `STORAGE_PROVIDER` = `google_sheets`
   - `GOOGLE_SERVICE_ACCOUNT_EMAIL` = your Google Service Account email
   - `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` = full PEM private key (keep `\n` escapes)
   - `GOOGLE_SHEETS_SPREADSHEET_ID` = your spreadsheet ID (shared with the Service Account as Editor)
   - `CREDENTIALS_ENCRYPTION_KEY` = random 32+ character string
   - `SESSION_SECRET` = random 32+ character string
   - `TRUSTED_PROXY_COUNT` = `1`
4. Deploy (or redeploy after adding env vars).
5. Open your Vercel URL and complete the **Company Setup Wizard**. All records will persist in your Google Sheet.

## PWA Installation

TimeMark includes a complete Web App Manifest, Service Worker (with `NetworkOnly` policy for `/api/*` so attendance actions never confirm offline), 192×192 / 512×512 / maskable PNG icons, Apple touch icon, offline fallback page, and an in-app **Install App** button.
