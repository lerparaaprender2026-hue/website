ALTER TABLE books ADD COLUMN format TEXT NOT NULL DEFAULT 'physical'
  CHECK (format IN ('physical', 'online'));

ALTER TABLE books ADD COLUMN access_url TEXT;
ALTER TABLE books ADD COLUMN publisher TEXT NOT NULL DEFAULT '';
ALTER TABLE books ADD COLUMN published_at TEXT NOT NULL DEFAULT '';
ALTER TABLE books ADD COLUMN description TEXT;
ALTER TABLE books ADD COLUMN minimum_degree INTEGER NOT NULL DEFAULT 0
  CHECK (minimum_degree BETWEEN 0 AND 33);
ALTER TABLE books ADD COLUMN image_url TEXT;

CREATE TABLE IF NOT EXISTS library_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO library_settings (key, value) VALUES ('library_name', 'Acervo');
