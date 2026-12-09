#!/bin/sh
# Crea el rol de la aplicación SIN superusuario ni BYPASSRLS (RLS solo aplica así)
# y una base UTF8 propiedad de ese rol. Lo ejecuta la imagen oficial de postgres
# una sola vez, al inicializar el volumen.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v app_password="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE selloclub_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD :'app_password';
CREATE DATABASE selloclub OWNER selloclub_app ENCODING 'UTF8' TEMPLATE template0;
SQL
