-- =============================================================================
-- Least-privilege application role for the `retrieva` database
-- =============================================================================
-- SQLi blast-radius reduction (defence-in-depth): the app must NOT connect as a
-- cluster superuser. Queries are already parameterised (Drizzle), so injection is
-- not exploitable today — but if an injection, logic bug, or RCE ever slipped
-- through, a superuser connection means unlimited damage (DROP DATABASE, read
-- pg_shadow, COPY ... TO PROGRAM -> shell, bypass RLS, touch other databases).
-- A non-superuser role that OWNS only its own database removes all of that.
--
-- IDEMPOTENT. Run ONCE by a superuser, connected to the `retrieva` database,
-- passing the app role's password via a psql variable (never hard-code it here):
--
--   psql "postgresql://<superuser>@<host>:5432/retrieva" \
--        -v app_password="$RETRIEVA_APP_DB_PASSWORD" \
--        -f db/roles/001-least-privilege-app-role.sql
--
-- Local docker stack:
--   docker exec -i shared-postgres \
--     psql -U postgres -d retrieva -v app_password="$RETRIEVA_APP_DB_PASSWORD" \
--     < db/roles/001-least-privilege-app-role.sql
--
-- Then point the app's DATABASE_URL at retrieva_app (see
-- docs/security/database-least-privilege.md). The app role OWNS the schema, so
-- the boot-time Drizzle migrations (DDL on its own objects) keep working.
-- =============================================================================

\set ON_ERROR_STOP on

-- 1. Create the login role IF it does not already exist (password from the psql var).
SELECT format('CREATE ROLE retrieva_app LOGIN PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'retrieva_app')
\gexec

-- 2. Always (re)assert the password + the ABSENCE of every cluster privilege.
--    This is the core of least privilege: no SUPERUSER / CREATEDB / CREATEROLE /
--    REPLICATION / BYPASSRLS — so the role cannot escape its own database.
SELECT format(
  'ALTER ROLE retrieva_app LOGIN PASSWORD %L '
  'NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
  :'app_password'
)
\gexec

-- 3. Let it own its own database + schema so migrations (DDL on ITS objects) work,
--    while staying powerless at the cluster level.
ALTER DATABASE retrieva OWNER TO retrieva_app;
ALTER SCHEMA public OWNER TO retrieva_app;

-- 4. Hand over objects created during bootstrap (tables / sequences / views) — scoped
--    to THIS database's public schema only. Newly migrated objects are owned by the
--    app role automatically (it is the connecting role going forward).
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT format('ALTER TABLE public.%I OWNER TO retrieva_app', tablename) AS cmd
           FROM pg_tables WHERE schemaname = 'public'
  LOOP EXECUTE r.cmd; END LOOP;

  FOR r IN SELECT format('ALTER SEQUENCE public.%I OWNER TO retrieva_app', sequencename) AS cmd
           FROM pg_sequences WHERE schemaname = 'public'
  LOOP EXECUTE r.cmd; END LOOP;

  FOR r IN SELECT format('ALTER VIEW public.%I OWNER TO retrieva_app', viewname) AS cmd
           FROM pg_views WHERE schemaname = 'public'
  LOOP EXECUTE r.cmd; END LOOP;
END $$;

-- 5. Usage + DML (defensive — ownership already covers it; this also covers objects the
--    role does not own, and sets DEFAULT PRIVILEGES for anything created by others).
GRANT USAGE, CREATE ON SCHEMA public TO retrieva_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO retrieva_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO retrieva_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO retrieva_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO retrieva_app;

-- 6. Reduce the default PUBLIC exposure (every role can create in public / connect).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE retrieva FROM PUBLIC;
GRANT CONNECT ON DATABASE retrieva TO retrieva_app;

-- Verify (prints the role's attributes — all the cluster flags must be false):
--   SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
--   FROM pg_roles WHERE rolname = 'retrieva_app';
