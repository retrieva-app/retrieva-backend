# Database least-privilege role

**Status:** script shipped (`db/roles/001-least-privilege-app-role.sql`); applying it + switching
`DATABASE_URL` is a deployment step (below).
**Class:** SQL-injection blast-radius reduction (defence-in-depth) — the third DORA/OWASP SQLi control
("restricted database permissions"), alongside the two already in place: **parameterised queries**
(Drizzle everywhere) and **input validation** (`validateParams` + Zod at the route boundary).

## Why

A SQLi assessment found **no exploitable injection** — every query is parameterised and SQLi-shaped input
is rejected at the boundary with `400`. But the application connects as the PostgreSQL **superuser**
(`DATABASE_URL=postgres:…@…/retrieva`). Superuser is the wrong posture regardless of exploitability: if an
injection, logic bug, or RCE ever slipped through, the blast radius is unlimited —

- `DROP DATABASE` / `DROP TABLE` on anything in the cluster,
- read `pg_shadow` / `pg_authid` (password hashes),
- `COPY … TO/FROM PROGRAM` → arbitrary shell on the DB host,
- bypass row-level security, read/write **other** databases, alter roles.

A non-superuser role that owns **only** the `retrieva` database removes every one of those.

## The role model

`retrieva_app` — a **LOGIN** role that is:

- `NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS` — no cluster power, cannot escape its DB;
- **owner of the `retrieva` database + its `public` schema** — so the app's boot-time Drizzle migrations
  (DDL on their own objects) keep working with no extra grants;
- granted `SELECT/INSERT/UPDATE/DELETE` + sequence usage (+ matching `DEFAULT PRIVILEGES`);
- `PUBLIC` is stripped of `CREATE ON SCHEMA public` and blanket DB access.

Script: [`db/roles/001-least-privilege-app-role.sql`](../../db/roles/001-least-privilege-app-role.sql)
(idempotent — safe to re-run; the password comes from a `psql` variable, never hard-coded).

## Apply it

### Local docker stack

```bash
# A dev password for the app role (store it; do not reuse the superuser's).
export RETRIEVA_APP_DB_PASSWORD='<generate one, e.g. openssl rand -hex 16>'

docker exec -i shared-postgres \
  psql -U postgres -d retrieva -v app_password="$RETRIEVA_APP_DB_PASSWORD" \
  < db/roles/001-least-privilege-app-role.sql
```

Then switch the app's connection string (the **only** app-side change):

```diff
# docker-compose.shared.yml (backend service env)
- DATABASE_URL=postgres:<superuser-pw>@postgres:5432/retrieva
+ DATABASE_URL=retrieva_app:<RETRIEVA_APP_DB_PASSWORD>@postgres:5432/retrieva
```

Restart the backend. Migrations run as `retrieva_app` (it owns the schema) and the app behaves identically
— only the privilege ceiling changed.

### Production (Neon / managed Postgres)

Neon and most managed providers give you a non-superuser owner role by default — **use it; do not use the
project's admin/owner-of-the-cluster role for the app.** Create a dedicated role, grant it ownership of the
app database/schema (or run this script with a superuser connection once), store its password in the
secret manager, and set the runtime `DATABASE_URL` to it. The image is unchanged — this is config only.

## Verify

```sql
-- All cluster flags must be false:
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
FROM pg_roles WHERE rolname = 'retrieva_app';

-- And prove the ceiling holds (run while connected AS retrieva_app — must ERROR):
--   COPY (SELECT 1) TO PROGRAM 'id';         -- must fail: superuser required
--   CREATE DATABASE evil;                     -- must fail: permission denied
--   SELECT * FROM pg_shadow;                  -- must fail: permission denied
```

A quick app smoke after the switch: the backend starts, migrations complete, and a read endpoint returns
data — i.e. normal DML works while the dangerous operations above are denied.

## Rollback

Point `DATABASE_URL` back at the superuser and restart. The `retrieva_app` role and the ownership changes
are harmless to leave in place; to remove entirely: `REASSIGN OWNED BY retrieva_app TO postgres;
DROP OWNED BY retrieva_app; DROP ROLE retrieva_app;` (connected to the `retrieva` database).
