CREATE TABLE books_new (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  isbn TEXT UNIQUE,
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO books_new (id, title, author, isbn, stock, created_at, updated_at)
SELECT id, title, author, isbn, stock, created_at, updated_at FROM books;

DROP TABLE books;
ALTER TABLE books_new RENAME TO books;

CREATE INDEX IF NOT EXISTS idx_books_title ON books(title);
