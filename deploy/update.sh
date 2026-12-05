#!/bin/sh
# Обновление сайта на сервере до последней версии из GitHub: sudo /opt/arena/deploy/update.sh
# Новые миграции базы применяются сами при запуске сервиса.
set -eu
cd /opt/arena
git pull --ff-only
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
systemctl restart arena
sleep 2
systemctl is-active --quiet arena && echo "Арена обновлена: $(git log -1 --format='%h %s')" || { journalctl -u arena -n 30 --no-pager; exit 1; }
