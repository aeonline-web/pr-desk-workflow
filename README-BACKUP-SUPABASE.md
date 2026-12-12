# PR Desk — Daily application-data backup to Supabase Storage

This workflow exports the PR Desk business tables to a **private** Supabase Storage bucket every day at **16:00 Asia/Bangkok** (09:00 UTC). GitHub Actions may start scheduled jobs later than the exact cron time.

## Files included

- `pr_requests`
- `pr_items`
- `purchase_orders`
- `purchase_order_lines`
- `po_line_pr_items`
- `goods_receipts`
- `goods_receipt_items`
- `purchasing_audit_log`

The export is a JSON snapshot of application data, not a PostgreSQL physical backup. It does not include Supabase Auth users, Storage file contents, database schema/functions, or secrets. Those need separate backup procedures.

## One-time GitHub setup

In the GitHub repository, open **Settings → Secrets and variables → Actions → New repository secret** and add:

- `SUPABASE_URL`: the Project URL from Supabase Project Settings → API.
- `SUPABASE_SERVICE_ROLE_KEY`: the service-role/secret server key from Supabase Project Settings → API Keys. Store it only as a GitHub Actions Secret. Never put it in React/Vite environment variables, source code, or the browser.

The workflow creates a private bucket named `pr-desk-backups` if it does not exist. If the bucket already exists, it must be private. Backups are stored under `daily/YYYY/MM/DD/` with a SHA-256 checksum file. Files older than 30 days are pruned automatically.

## Run and verify

1. Push this project to the repository's default branch.
2. Open **Actions → PR Desk Daily Backup to Supabase Storage → Run workflow** for the first manual test.
3. Confirm the run is green.
4. In Supabase → Storage, confirm the private `pr-desk-backups` bucket contains a JSON backup and its `.sha256` file.

## Important limitations

- Supabase Free projects can be paused for inactivity. A scheduled job cannot upload while the project is paused or unreachable; this workflow does not guarantee prevention of auto-pause.
- Because the backup is stored in the same Supabase project, it is not an independent disaster-recovery copy if the entire project/account is deleted or compromised.
- The bucket uses the project's Storage quota. The workflow retains the latest 30 days of daily JSON backups; large datasets may exceed the Free Storage quota.
- This is an export-only backup. Do not use it as a restore tool without a separately reviewed restore procedure.
