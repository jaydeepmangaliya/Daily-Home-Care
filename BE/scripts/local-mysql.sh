#!/usr/bin/env bash
# DEV-ONLY: a private MySQL instance owned by you, stored inside this project.
# It does not touch any other MySQL on your Mac. Port 3307, user root, NO password.
# Never use this setup in test/staging/production.
set -euo pipefail

BASE="$(cd "$(dirname "$0")/.." && pwd)/.local-db"
DATA="$BASE/data"
SOCK="$BASE/mysql.sock"
PIDF="$BASE/mysql.pid"
LOG="$BASE/mysql.log"
PORT=3307
MYSQLD="${MYSQLD:-/usr/local/mysql/bin/mysqld}"
MYSQL="${MYSQL:-/usr/local/mysql/bin/mysql}"
MYSQLADMIN="${MYSQLADMIN:-/usr/local/mysql/bin/mysqladmin}"

case "${1:-}" in
  start)
    mkdir -p "$BASE"
    if [ ! -d "$DATA/mysql" ]; then
      echo "Initialising local MySQL data dir..."
      "$MYSQLD" --no-defaults --initialize-insecure --datadir="$DATA" --log-error="$LOG"
    fi
    if "$MYSQLADMIN" --no-defaults -uroot -S "$SOCK" ping >/dev/null 2>&1; then
      echo "Local MySQL already running on port $PORT"; exit 0
    fi
    nohup "$MYSQLD" --no-defaults --datadir="$DATA" --port=$PORT --bind-address=127.0.0.1 \
      --mysqlx=OFF --socket="$SOCK" --pid-file="$PIDF" --log-error="$LOG" \
      --default-time-zone=+00:00 >/dev/null 2>&1 &
    for i in $(seq 1 40); do
      if "$MYSQLADMIN" --no-defaults -uroot -S "$SOCK" ping >/dev/null 2>&1; then break; fi
      sleep 0.5
    done
    "$MYSQL" --no-defaults -uroot -S "$SOCK" -e "CREATE DATABASE IF NOT EXISTS dailyhomecare CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci; CREATE DATABASE IF NOT EXISTS dailyhomecare_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"
    echo "Local MySQL ready on 127.0.0.1:$PORT (databases: dailyhomecare, dailyhomecare_test)"
    ;;
  stop)
    "$MYSQLADMIN" --no-defaults -uroot -S "$SOCK" shutdown && echo "Stopped"
    ;;
  *)
    echo "usage: $0 start|stop"; exit 1;;
esac
