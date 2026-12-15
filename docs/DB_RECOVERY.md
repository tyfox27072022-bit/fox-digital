# D1 backup and recovery

## Current backups

- Production database: `fox-digital` (`b2188c94-3497-49e8-bd93-d741f457f26a`).
- Cloudflare D1 Time Travel is always on. On the current Workers Free plan it can restore to a point within the previous 7 days. It is the short-window recovery option, not an independently stored export. [Cloudflare Time Travel documentation](https://developers.cloudflare.com/d1/reference/time-travel/).
- Latest encrypted export: `C:\Users\ty\Documents\FoxDigitalBackups\fox-digital-prod-20261215-012637.sql.dpapi`.
- Latest manifest and SHA-256: `C:\Users\ty\Documents\FoxDigitalBackups\fox-digital-prod-20261215-012637.manifest.json`.
- The export covers schema and data through migration `0023_daily_business_reports.sql`; it contains customer/business records and must be treated as confidential. Windows DPAPI CurrentUser encryption protects the SQL file. The directory ACL is limited to the Windows owner and SYSTEM. The file can be decrypted only under the same Windows user profile on this machine. The local export is not an off-device backup.
- Keep this manual snapshot for 90 days, then remove it after a newer export has been created and verified. Retention is currently manual; no recurring export to R2 or another service is configured.

To create the next encrypted manual snapshot, run `./scripts/backup-d1.ps1` from the repository root in the same Windows user profile. It verifies the production database ID, restricts the backup directory ACL, captures Wrangler's temporary signed export URL without printing it, encrypts the SQL with Windows DPAPI, writes a hash manifest, and removes the plaintext SQL file. The export briefly blocks production D1 queries while Cloudflare prepares it.

## Restore rehearsal (completed)

The encrypted export was decrypted only to per-user temporary files and restored into isolated D1 database `fox-digital-restore-test-script-20261215` in WEUR. The production Worker is not bound to that test database. It restored 55 application tables, 34 indexes and 23 migration records. Counts matched for the owner account (1), marketing content (30), agent queue (190) and audit records (582). The production database remained at 55 tables and 1,097,728 bytes; the restore commands targeted only the isolated database.

Wrangler's SQL export interleaves table definitions and data rows. For this project's foreign keys, replaying the raw export directly failed because early marketing rows referenced a table defined later. `scripts/prepare-d1-restore.py` orders the definitions before data and indexes. `scripts/restore-d1-test.ps1` decrypts the current-user backup, checks that the target name is a restore-test database and that it is empty, refuses the production database ID, imports the reordered file, and deletes temporary plaintext files.

## Rehearse a future snapshot into a fresh test database

Run from a trusted Windows session signed in as the same user who created the encrypted export:

1. From the repository root, create a new test database in Western Europe:

   `node node_modules/wrangler/bin/wrangler.js d1 create fox-digital-restore-test-YYYYMMDD --location weur`

2. Restore the encrypted export into that empty test database:

   `./scripts/restore-d1-test.ps1 -BackupPath C:\Users\ty\Documents\FoxDigitalBackups\fox-digital-prod-20261215-012637.sql.dpapi -Database fox-digital-restore-test-YYYYMMDD`

3. Check `d1 info` for 55 tables and run read-only checks for `d1_migrations`, key row counts, and indexes, for example:

   `node node_modules/wrangler/bin/wrangler.js d1 execute fox-digital-restore-test-YYYYMMDD --remote --command "SELECT (SELECT COUNT(*) FROM d1_migrations) AS migrations, (SELECT COUNT(*) FROM marketing_content) AS marketing_content, (SELECT COUNT(*) FROM agent_work_queue) AS queued_work, (SELECT COUNT(*) FROM audit_logs) AS audit_entries; SELECT COUNT(*) AS indexes FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'"`

4. Delete the temporary test database after verification if it is not needed. Do not bind it to the production Worker or leave production customer data in an unused test copy.

## Production recovery procedure

Use this only for a real incident, after identifying the affected data and an exact recovery point:

1. Pause owner operations with the dashboard emergency stop and stop deployments/migrations that could write to D1.
2. Make a fresh encrypted export using the same backup procedure. Confirm its manifest and hash. Record the current Time Travel bookmark with `node node_modules/wrangler/bin/wrangler.js d1 time-travel info fox-digital` so a mistaken restore can be undone.
3. For a point within the last 7 days, inspect the proposed recovery timestamp/bookmark first. A Time Travel restore overwrites the live database in place. Do not run it against production during a rehearsal.
4. If recovery is needed from an SQL export, first run the full restore rehearsal above and compare records. Do not use `scripts/restore-d1-test.ps1` for production; it deliberately refuses the production database.
5. Only after the owner has reviewed the recovery point and expected data loss, run the production Time Travel restore or a separately reviewed import. Recheck migrations, important rows, indexes, login and customer status/payment journeys before resuming the Worker.
6. If the restore was wrong, use the previous bookmark returned by Cloudflare to undo it. Cloudflare code rollback does not roll back D1 data.

No production restore was performed during the rehearsal.
