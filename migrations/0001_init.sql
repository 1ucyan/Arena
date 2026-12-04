-- Арена, схема 2: турниры и доступ организатора.
-- Ключи организатора и сессии хранятся только как отпечатки SHA-256. Ничто здесь не указывает на
-- человека: нет учётных записей, адресов почты и IP-адресов.

-- doc: документ турнира (формат описан в public/engine.js, версия 2): настройки, участники,
-- жеребьёвка и результаты. Матчи и таблицы страница вычисляет из него сама.
CREATE TABLE tournaments (
  id text PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  doc text NOT NULL CHECK (json_valid(doc)),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived integer NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  key_hash text NOT NULL CHECK (length(key_hash) = 64),
  created_at integer NOT NULL,
  updated_at integer NOT NULL
) STRICT;

-- Сессия устройства (cookie __Host-arena_session) и турниры, которыми оно управляет.
CREATE TABLE sessions (
  session_hash text PRIMARY KEY NOT NULL CHECK (length(session_hash) = 64),
  expires_at integer NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX sessions_expires ON sessions (expires_at);

CREATE TABLE session_grants (
  session_hash text NOT NULL REFERENCES sessions (session_hash) ON DELETE CASCADE,
  tournament_id text NOT NULL REFERENCES tournaments (id) ON DELETE CASCADE,
  PRIMARY KEY (session_hash, tournament_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX session_grants_tournament ON session_grants (tournament_id);
