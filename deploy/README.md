# Арена на своём сервере (VPS)

Тот же сайт, что и на Cloudflare, но на обычном сервере с Ubuntu: код Worker'а из `src/` запускает Node (`server/node.js`), турниры хранятся в файле SQLite, HTTPS даёт Caddy. Версия для Cloudflare продолжает работать из этой же папки, ничего не меняя.

| На Cloudflare | На сервере |
|---|---|
| D1 | SQLite-файл `/var/lib/arena/arena.db` (встроенный в Node `node:sqlite`) |
| Durable Object (табло в реальном времени) | WebSocket в процессе Node (пакет `ws`) |
| Rate Limiting | счётчики в памяти, те же лимиты |
| Cron 03:30 UTC | таймер в процессе |
| Статические файлы | `public/`, отдаёт Node |
| HTTPS | Caddy (Let's Encrypt) |

## Что нужно

- Ubuntu 22.04/24.04, 1 ГБ RAM достаточно.
- Домен с A-записью на IP сервера (здесь основной адрес `arena.vnlab.ru`; `vnlab.ru` и `www.vnlab.ru` ведут на него).
- Открытые порты 22, 80, 443.

## Установка (один раз)

```bash
# 1. Node 22 (≥ 22.15), Caddy, sqlite3 для бэкапов
#    Node: https://github.com/nodesource/distributions, Caddy: https://caddyserver.com/docs/install#debian-ubuntu-raspbian
sudo apt install -y sqlite3 git

# 2. Код
sudo git clone https://github.com/1ucyan/arena.git /opt/arena
cd /opt/arena && sudo npm ci --omit=dev --ignore-scripts

# 3. Пользователь сервиса и настройки
sudo useradd --system --home /var/lib/arena --shell /usr/sbin/nologin arena
sudo mkdir -p /etc/arena
sudo cp deploy/arena.env.example /etc/arena/arena.env
sudo nano /etc/arena/arena.env          # ADMIN_PASSWORD=… (openssl rand -base64 18)
sudo chown root:arena /etc/arena/arena.env && sudo chmod 640 /etc/arena/arena.env

# 4. Сервис и ночной бэкап
sudo cp deploy/arena.service deploy/arena-backup.service deploy/arena-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now arena arena-backup.timer

# 5. Caddy (домен уже должен указывать на сервер)
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl reload caddy

# 6. Firewall
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443 && sudo ufw enable
```

Таблицы базы создаются при первом запуске сервиса (`migrations/`); новые миграции тоже применяются сами при запуске.

## Повседневное

| Задача | Команда |
|---|---|
| Обновить сайт из GitHub | `sudo /opt/arena/deploy/update.sh` |
| Состояние | `systemctl status arena` |
| Журнал | `journalctl -u arena -f` |
| Перезапуск | `sudo systemctl restart arena` |
| Бэкап сейчас | `sudo systemctl start arena-backup` |
| Бэкапы | `/var/lib/arena/backups/` (14 последних, `arena-ГГГГ-ММ-ДД.db.gz`) |
| Сменить пароль админки | правка `/etc/arena/arena.env`, затем `sudo systemctl restart arena` |

Бэкапы лежат на том же сервере: время от времени копируйте их к себе, например `scp admin@сервер:/var/lib/arena/backups/*.gz .` (нужны права на чтение: `sudo` или группа `arena`).

## Восстановление из бэкапа

```bash
sudo systemctl stop arena
gunzip -c /var/lib/arena/backups/arena-2026-12-05.db.gz | sudo -u arena tee /var/lib/arena/arena.db > /dev/null
sudo rm -f /var/lib/arena/arena.db-wal /var/lib/arena/arena.db-shm
sudo systemctl start arena
```

## Перенос турниров из Cloudflare D1

```bash
# на компьютере с wrangler, в папке проекта
npm run db:backup                         # → backup.sql
scp backup.sql admin@сервер:/tmp/
# на сервере: база должна быть новой (сервис остановлен, файла arena.db нет)
sudo systemctl stop arena
sudo rm -f /var/lib/arena/arena.db*
sudo -u arena sqlite3 /var/lib/arena/arena.db < /tmp/backup.sql
sudo systemctl start arena && rm /tmp/backup.sql
```

Схема та же (D1 — это SQLite), список применённых миграций переносится вместе с данными.

## Запуск на своём компьютере

```bash
npm install
ADMIN_PASSWORD=проверка npm run server     # http://127.0.0.1:8787, база ./arena.db
```

Cookie организатора и админки помечены `Secure`: Chrome принимает их и на `http://localhost`, но не по IP-адресу сети.
