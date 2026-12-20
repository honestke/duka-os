#!/bin/sh
# Runs once, when the Postgres volume is first created. Makes the API's login
# role. Migrations (run as the owner) create duka_app and grant it table rights.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v api_password="$DUKA_API_PASSWORD" <<'SQL'
CREATE ROLE duka_app NOLOGIN;
CREATE ROLE duka_api LOGIN PASSWORD :'api_password' IN ROLE duka_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
