import type { D1Database } from "@cloudflare/workers-types";

export interface Book {
  id: string;
  title: string;
  author: string;
  isbn: string | null;
  stock: number;
  format: "physical" | "online";
  access_url: string | null;
  publisher: string | null;
  published_at: string | null;
  description: string | null;
  minimum_degree: number;
  image_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface BookInput {
  title: string;
  author: string;
  isbn?: string | null;
  stock?: number;
  format: "physical" | "online";
  access_url?: string | null;
  publisher: string;
  published_at: string;
  description?: string | null;
  minimum_degree: number;
  image_url?: string | null;
}

export async function listBooks(db: D1Database): Promise<Book[]> {
  const result = await db
    .prepare("SELECT * FROM books ORDER BY title COLLATE NOCASE")
    .all<Book>();
  return result.results;
}

export async function findBook(db: D1Database, id: string): Promise<Book | null> {
  return db.prepare("SELECT * FROM books WHERE id = ?").bind(id).first<Book>();
}

export async function createBook(db: D1Database, input: BookInput): Promise<Book> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO books (
        id, title, author, isbn, stock, format, access_url, publisher,
        published_at, description, minimum_degree, image_url
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.title,
      input.author,
      input.isbn ?? null,
      input.stock ?? 0,
      input.format,
      input.format === "online" ? input.access_url : null,
      input.publisher,
      input.published_at,
      input.description?.trim() || null,
      input.minimum_degree,
      input.image_url?.trim() || null,
    )
    .run();

  const book = await findBook(db, id);
  if (!book) throw new Error("O livro criado não foi encontrado.");
  return book;
}

export async function updateBook(
  db: D1Database,
  id: string,
  input: BookInput,
): Promise<Book | null> {
  const result = await db
    .prepare(
      `UPDATE books
       SET title = ?, author = ?, isbn = ?, stock = ?, format = ?, access_url = ?,
           publisher = ?, published_at = ?, description = ?, minimum_degree = ?,
           image_url = ?, updated_at = datetime('now')
       WHERE id = ?`,
    )
    .bind(
      input.title,
      input.author,
      input.isbn ?? null,
      input.stock ?? 0,
      input.format,
      input.format === "online" ? input.access_url : null,
      input.publisher,
      input.published_at,
      input.description?.trim() || null,
      input.minimum_degree,
      input.image_url?.trim() || null,
      id,
    )
    .run();

  if (result.meta.changes === 0) return null;
  return findBook(db, id);
}

export async function deleteBook(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare("DELETE FROM books WHERE id = ?").bind(id).run();
  return result.meta.changes > 0;
}