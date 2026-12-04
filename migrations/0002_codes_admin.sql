-- Арена, схема 3: код организатора, отметки активности и вход администратора.
--
-- organizer_code: код организатора (12 знаков base32 Крокфорда). Он хранится в открытом виде,
-- чтобы организатор мог снова увидеть его в «Доступе организатора», и он же находит турнир при
-- входе с главной страницы, поэтому коды уникальны. Прежние ключи (key_hash) больше не
-- проверяются: у существующих турниров появляются новые коды, а их сессии остаются в силе.
ALTER TABLE tournaments ADD COLUMN organizer_code text;
UPDATE tournaments SET organizer_code = upper(hex(randomblob(6))) WHERE organizer_code IS NULL;
CREATE UNIQUE INDEX tournaments_organizer_code ON tournaments (organizer_code);

-- last_login_at: последний вход организатора (создание, вход по коду или ссылке, открытие
-- турнира организатором). last_result_at: последнее изменение результатов, счёта, площадки или
-- судьи матча.
ALTER TABLE tournaments ADD COLUMN last_login_at integer;
ALTER TABLE tournaments ADD COLUMN last_result_at integer;
UPDATE tournaments SET last_login_at = created_at;
UPDATE tournaments SET last_result_at = updated_at WHERE json_extract(doc, '$.results') <> '{}';

-- Сессии администратора (cookie __Host-arena_admin), только отпечатки SHA-256.
CREATE TABLE admin_sessions (
  session_hash text PRIMARY KEY NOT NULL CHECK (length(session_hash) = 64),
  expires_at integer NOT NULL
) STRICT, WITHOUT ROWID;
