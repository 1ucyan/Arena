#!/bin/sh
# Ночной бэкап базы: согласованная копия работающей базы (sqlite3 .backup), сжатая gzip.
# Хранятся последние 14. Запускает arena-backup.timer.
set -eu
DB=/var/lib/arena/arena.db
DIR=/var/lib/arena/backups
mkdir -p "$DIR"
FILE="$DIR/arena-$(date -u +%Y-%m-%d).db"
rm -f "$FILE" "$FILE.gz"
sqlite3 "$DB" ".backup '$FILE'"
gzip "$FILE"
ls -1t "$DIR"/arena-*.db.gz | tail -n +15 | xargs -r rm -f
