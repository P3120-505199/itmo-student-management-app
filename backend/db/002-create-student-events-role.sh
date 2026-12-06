#!/bin/sh
set -eu
: "${STUDENT_EVENTS_DB_USER:=student_events_reader}"
: "${STUDENT_EVENTS_DB_PASSWORD:?STUDENT_EVENTS_DB_PASSWORD must be set}"
psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  --set=student_events_db_user="$STUDENT_EVENTS_DB_USER" \
  --set=student_events_db_password="$STUDENT_EVENTS_DB_PASSWORD" \
  --file=/grant_student_events_reader.sql
