-- Арена, схема 4: сведения для списка администратора в строке турнира, без отпечатка ключа.
--
-- key_hash: отпечаток прежнего ключа организатора. С версии 3 вход идёт по organizer_code, и
-- отпечаток больше нигде не читается.
ALTER TABLE tournaments DROP COLUMN key_hash;

-- Список администратора читает только эти колонки и не загружает документы турниров. Сервер
-- заполняет их из документа при каждом сохранении. played, total, winner: прогресс, который
-- страница вычисляет тем же движком (engine.js, progress). search: название строчными буквами,
-- «ё» как «е», для поиска.
ALTER TABLE tournaments ADD COLUMN name text NOT NULL DEFAULT '';
ALTER TABLE tournaments ADD COLUMN search text NOT NULL DEFAULT '';
ALTER TABLE tournaments ADD COLUMN sport text NOT NULL DEFAULT '';
ALTER TABLE tournaments ADD COLUMN format text NOT NULL DEFAULT '';
ALTER TABLE tournaments ADD COLUMN date text NOT NULL DEFAULT '';
ALTER TABLE tournaments ADD COLUMN date_end text NOT NULL DEFAULT '';
ALTER TABLE tournaments ADD COLUMN players integer NOT NULL DEFAULT 0;
ALTER TABLE tournaments ADD COLUMN finished integer NOT NULL DEFAULT 0;
ALTER TABLE tournaments ADD COLUMN played integer NOT NULL DEFAULT 0;
ALTER TABLE tournaments ADD COLUMN total integer NOT NULL DEFAULT 0;
ALTER TABLE tournaments ADD COLUMN winner text;

-- Турниры, сохранённые раньше: сведения из документа. Прогресс у них появится при следующем
-- сохранении, а поиск по русским буквам начнёт учитывать регистр тоже после него.
UPDATE tournaments SET name = json_extract(doc, '$.name'), search = lower(json_extract(doc, '$.name')),
  sport = json_extract(doc, '$.sport'), format = json_extract(doc, '$.format'),
  date = coalesce(json_extract(doc, '$.date'), ''), date_end = coalesce(json_extract(doc, '$.dateEnd'), ''),
  players = json_array_length(doc, '$.players'), finished = coalesce(json_extract(doc, '$.finished'), 0);

CREATE INDEX tournaments_created ON tournaments (created_at);
