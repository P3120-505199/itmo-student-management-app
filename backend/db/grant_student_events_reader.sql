-- Run with psql variables student_events_db_user and student_events_db_password.
\set ON_ERROR_STOP on
SELECT format(
  'CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS',
  :'student_events_db_user', :'student_events_db_password'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'student_events_db_user')
\gexec
SELECT format(
  'ALTER ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS',
  :'student_events_db_user', :'student_events_db_password'
)
\gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), :'student_events_db_user')
\gexec
SELECT format('REVOKE TEMP ON DATABASE %I FROM %I', current_database(), :'student_events_db_user')
\gexec
GRANT USAGE ON SCHEMA public TO :"student_events_db_user";
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM :"student_events_db_user";
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM :"student_events_db_user";
REVOKE CREATE ON SCHEMA public FROM :"student_events_db_user";
GRANT SELECT ON audit_log TO :"student_events_db_user";
