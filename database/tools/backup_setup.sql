-- One-time setup for scripts/backup.js. Run as postgres on any database, WITHOUT --single-transaction
-- (ALTER SYSTEM cannot run inside a transaction):
--   psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f database/tools/backup_setup.sql
-- Then set the password in psql with \password pms_backup (it is never stored in the project).

-- Backup login: may only take backups (REPLICATION); it cannot read or change any table. Created only if missing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pms_backup') THEN
    CREATE ROLE pms_backup LOGIN REPLICATION;
  END IF;
END $$;

-- Incremental backups (PostgreSQL 17+) need WAL summaries. Takes effect on reload, no restart.
ALTER SYSTEM SET summarize_wal = on;
SELECT pg_reload_conf();

SELECT rolname, rolcanlogin, rolreplication, rolsuper FROM pg_roles WHERE rolname = 'pms_backup';
