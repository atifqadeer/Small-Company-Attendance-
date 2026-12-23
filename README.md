# TimeMark — Company Employee Attendance Management System

A full-stack, installable Progressive Web App (PWA) for managing employees, tracking server-verified attendance, enforcing office IP/CIDR restrictions, and exporting workforce reports.

## Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Recharts, `vite-plugin-pwa`
- **Backend**: Express + TypeScript (`server.ts`, `server/`)
- **Storage Adapters**:
  1. **TXT/JSON File Storage** (default for local development / persistent disk): Atomic writes with per-file promise locking in `./storage/*.txt` and SHA-256 backup/restore verification.
  2. **Google Sheets API v4** (recommended for serverless production): Automatically creates and syncs `Company`, `Admins`, `Employees`, `Departments`, `Attendance`, `Corrections`, `Settings`, `Sessions`, and `Audit Logs` worksheets.
- **Security**: `bcryptjs` password hashing, AES-256-GCM encryption for stored Google private keys, HTTP-only secure partitioned session cookies + in-memory Bearer token support, trusted proxy IP extraction, IP/CIDR matching via `ipaddr.js`, login lockout rate limiting, CSRF origin verification, CSV formula-injection neutralization, and complete audit logging.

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
5. Or open **Admin Dashboard → Database Settings**, enter your Service Account email, Private Key, and Spreadsheet ID/URL, click **Verify Credentials & Bootstrap Sheets**, and activate Google Sheets storage (with optional data migration from TXT/JSON).

## Important Deployment Note

Serverless platforms (such as Vercel) do **not** provide persistent writable local filesystems. Always configure **Google Sheets** (or attach a persistent external database) for production deployments, and set `TRUSTED_PROXY_COUNT` accurately for your hosting provider so IP restrictions evaluate the true client IP address.

## PWA Installation

TimeMark includes a complete Web App Manifest, Service Worker (with `NetworkOnly` policy for `/api/*` so attendance actions never confirm offline), 192×192 / 512×512 / maskable PNG icons, Apple touch icon, offline fallback page, and an in-app **Install App** button.
