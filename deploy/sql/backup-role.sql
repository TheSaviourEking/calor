-- calor_backup: the read-only role kit/backup.sh dumps with (PG_USER=calor_backup in
-- /etc/server-kit/backup.d/calor.env). LOGIN without a password: the official postgres image
-- trusts only connections from inside its own container (the socket docker exec uses, and
-- loopback) and asks every other connection for a password, so this role cannot log in from
-- another container. Idempotent; the rollout applies it after postgres
-- is healthy, before the backup and the migration:
--   docker exec -i calor-postgres-1 psql -q -v ON_ERROR_STOP=1 -U calor -d calor < deploy/sql/backup-role.sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'calor_backup') THEN
    CREATE ROLE calor_backup LOGIN;
  END IF;
END
$$;

-- Whatever state an earlier run or a person left it in: log in, nothing more, no password.
ALTER ROLE calor_backup WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD NULL;

-- SELECT on every table, view and sequence, USAGE on every schema, now and later. Granted only
-- when missing, so a rerun prints nothing.
DO $$
BEGIN
  IF NOT pg_has_role('calor_backup', 'pg_read_all_data', 'MEMBER') THEN
    GRANT pg_read_all_data TO calor_backup;
  END IF;
END
$$;
