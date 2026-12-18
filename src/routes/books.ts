import { Hono } from "hono";
import {
  createBook,
  deleteBook,
  findBook,
  listBooks,
  updateBook,
  type Book,
  type BookInput,
} from "../db/books.ts";
import { createAuth } from "../auth.ts";
import type { Env } from "../env.ts";
import { createRestD1 } from "../db/rest-d1.ts";
import { writeSystemLog } from "../logging.ts";
import { isValidDegree } from "../../shared/degree.ts";

const books = new Hono<{ Bindings: Env }>();

function isValidUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

books.use("*", async (c, next) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Autenticação obrigatória." }, 401);
  if (session.user.role !== "admin" && session.user.role !== "user") {
    return c.json({ error: "Papel de usuário inválido." }, 403);
  }
  if (c.req.method !== "GET" && session.user.role !== "admin") {
    return c.json({ error: "Apenas administradores podem alterar o catálogo." }, 403);
  }
  await next();

  if (c.req.method !== "GET" && c.res.status >= 200 && c.res.status < 300) {
    const action = c.req.method === "POST" ? "Criou" : c.req.method === "PUT" ? "Atualizou" : "Removeu";
    await createRestD1(c.env)
      .prepare("INSERT INTO activity_log (id, actor_id, actor_name, action, target, detail) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), session.user.id, session.user.name, action, "Livro", `${c.req.method} ${c.req.path}`)
      .run();
  }
});

function parseBookInput(value: unknown): { input: BookInput | null; error: string | null } {
  if (!value || typeof value !== "object") {
    return { input: null, error: "Dados do livro inválidos." };
  }
  const input = value as Record<string, unknown>;
  if (typeof input.title !== "string" || !input.title.trim()) {
    return { input: null, error: "Informe o nome do livro." };
  }
  if (typeof input.author !== "string" || !input.author.trim()) {
    return { input: null, error: "Informe o autor do livro." };
  }
  if (input.format !== "physical" && input.format !== "online") {
    return { input: null, error: "Selecione se o livro é físico ou online." };
  }
  if (typeof input.publisher !== "string" || !input.publisher.trim()) {
    return { input: null, error: "Informe a editora do livro." };
  }
  if (typeof input.published_at !== "string" || !input.published_at.trim()) {
    return { input: null, error: "Informe a data de publicação do livro." };
  }
  if (
    !isValidDegree(input.minimum_degree)
  ) {
    return { input: null, error: "O grau mínimo deve ser um número inteiro entre 0 e 33." };
  }
  if (input.format === "online" &&
    (typeof input.access_url !== "string" || !isValidUrl(input.access_url))) {
    return { input: null, error: "Informe um link válido para o livro online." };
  }
  if (input.format === "physical" && input.access_url) {
    return { input: null, error: "Livros físicos não podem possuir link de acesso." };
  }
  if (input.image_url !== undefined &&
    input.image_url !== null &&
    (typeof input.image_url !== "string" ||
      (input.image_url.trim() !== "" && !isValidUrl(input.image_url)))) {
    return { input: null, error: "Informe uma URL de imagem válida." };
  }
  if (
    (input.stock !== undefined &&
      (typeof input.stock !== "number" || !Number.isInteger(input.stock) || input.stock < 0)) ||
    (input.isbn !== undefined && input.isbn !== null && typeof input.isbn !== "string")
  ) {
    return { input: null, error: "Dados do livro inválidos." };
  }

  return { input: {
    title: input.title.trim(),
    author: input.author.trim(),
    isbn: typeof input.isbn === "string" ? input.isbn.trim() || null : null,
    stock: typeof input.stock === "number" ? input.stock : 0,
    format: input.format,
    access_url: input.format === "online" && typeof input.access_url === "string"
      ? input.access_url.trim()
      : null,
    publisher: input.publisher.trim(),
    published_at: input.published_at.trim(),
    description: typeof input.description === "string" ? input.description.trim() || null : null,
    minimum_degree: input.minimum_degree,
    image_url: typeof input.image_url === "string" ? input.image_url.trim() || null : null,
  }, error: null };
}

books.get("/", async (c) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  const db = createRestD1(c.env);
  if (session?.user.role === "admin") return c.json(await listBooks(db));
  const degree = isValidDegree(session?.user.degree) ? session.user.degree : 0;
  const result = await db
    .prepare(
      `SELECT * FROM books
       WHERE typeof(minimum_degree) = 'integer'
         AND minimum_degree BETWEEN 0 AND 33
         AND minimum_degree <= ?
         AND (
           format <> 'physical'
           OR NOT EXISTS (
             SELECT 1 FROM loans
             WHERE loans.book_id = books.id AND loans.returned_at IS NULL
           )
         )
       ORDER BY title COLLATE NOCASE`,
    )
    .bind(degree)
    .all<Book>();
  return c.json(result.results);
});

books.get("/lookup", async (c) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (session?.user.role !== "admin") return c.json({ error: "Apenas administradores podem consultar livros." }, 403);

  const isbn = (c.req.query("isbn") ?? "").replace(/[-\s]/g, "");
  if (!/^\d{10,13}$/.test(isbn)) return c.json({ error: "Informe um ISBN válido com 10 ou 13 dígitos." }, 400);
  if (!c.env.GOOGLE_BOOKS_API_KEY?.trim()) {
    return c.json({ error: "A consulta do Google Books ainda não foi configurada no servidor." }, 503);
  }

  const url = new URL("https://www.googleapis.com/books/v1/volumes");
  url.searchParams.set("q", `isbn:${isbn}`);
  url.searchParams.set("maxResults", "10");
  url.searchParams.set("key", c.env.GOOGLE_BOOKS_API_KEY);
  const response = await fetch(url);
  if (!response.ok) return c.json({ error: "Não foi possível consultar o Google Books agora." }, 502);

  const data = await response.json() as {
    totalItems?: number;
    items?: Array<{ volumeInfo?: {
      title?: string;
      authors?: string[];
      publisher?: string;
      publishedDate?: string;
      description?: string;
      imageLinks?: { thumbnail?: string; smallThumbnail?: string; medium?: string; large?: string; extraLarge?: string };
      industryIdentifiers?: Array<{ type?: string; identifier?: string }>;
    } }>;
  };
  const normalizedIsbn = isbn.replace(/[^\dX]/gi, "").toUpperCase();
  const matchingItem = data.items?.find((item) =>
    item.volumeInfo?.industryIdentifiers?.some((identifier) =>
      identifier.identifier?.replace(/[^\dX]/gi, "").toUpperCase() === normalizedIsbn,
    ),
  );
  const info = matchingItem?.volumeInfo;
  if (!info?.title) return c.json({ error: "Nenhum livro encontrado para este ISBN." }, 404);

  const publishedDate = info.publishedDate?.match(/^\d{4}-\d{2}-\d{2}/)?.[0]
    ?? (info.publishedDate?.match(/^\d{4}/)?.[0] ? `${info.publishedDate.slice(0, 4)}-01-01` : null);
  const links = info.imageLinks;
  const imageUrl = [links?.thumbnail, links?.smallThumbnail, links?.medium, links?.large, links?.extraLarge]
    .find((candidate) => candidate && isValidUrl(candidate)) ?? null;

  return c.json({
    title: info.title,
    author: info.authors?.join(", ") || null,
    isbn,
    publisher: info.publisher || null,
    published_at: publishedDate,
    description: info.description || null,
    image_url: imageUrl?.replace(/^http:/, "https:") ?? null,
  });
});

books.get("/:id", async (c) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  const db = createRestD1(c.env);
  const book = await findBook(db, c.req.param("id"));
  if (!book) return c.json({ error: "Livro não encontrado." }, 404);
  if (session?.user.role !== "admin") {
    const degree = isValidDegree(session?.user.degree) ? session.user.degree : 0;
    if (!isValidDegree(Number((book as Book).minimum_degree))) {
      return c.json({ error: "Este livro possui um grau mínimo inválido. Peça a uma administradora para corrigir o cadastro." }, 409);
    }
    if ((book as Book).minimum_degree > degree) {
      return c.json({ error: "Seu grau não permite acessar este livro." }, 403);
    }
    if (book.format === "physical") {
      const activeLoan = await db
        .prepare("SELECT id FROM loans WHERE book_id = ? AND returned_at IS NULL LIMIT 1")
        .bind(book.id)
        .first<{ id: string }>();
      if (activeLoan) return c.json({ error: "Livro não encontrado." }, 404);
    }
  }
  return c.json(book);
});

books.post("/", async (c) => {
  let parsed: { input: BookInput | null; error: string | null };
  try {
    parsed = parseBookInput(await c.req.json());
  } catch {
    parsed = { input: null, error: "Dados do livro inválidos." };
  }
  if (parsed.error) {
    await writeSystemLog(c.env, {
      level: "warning",
      area: "Cadastro de livros",
      message: parsed.error,
      technicalDetail: "Validação do payload rejeitou o cadastro antes de acessar o banco.",
      statusCode: 400,
    });
    return c.json({ error: parsed.error }, 400);
  }
  const input = parsed.input;
  if (!input) return c.json({ error: "Dados do livro inválidos." }, 400);
  return c.json(await createBook(createRestD1(c.env), input), 201);
});

books.put("/:id", async (c) => {
  let parsed: { input: BookInput | null; error: string | null };
  try {
    parsed = parseBookInput(await c.req.json());
  } catch {
    parsed = { input: null, error: "Dados do livro inválidos." };
  }
  if (parsed.error) {
    await writeSystemLog(c.env, {
      level: "warning",
      area: "Edição de livros",
      message: parsed.error,
      technicalDetail: "Validação do payload rejeitou a edição antes de acessar o banco.",
      statusCode: 400,
    });
    return c.json({ error: parsed.error }, 400);
  }
  const input = parsed.input;
  if (!input) return c.json({ error: "Dados do livro inválidos." }, 400);

  const db = createRestD1(c.env);
  if (input.format === "online") {
    const active = await db.prepare(
      `SELECT
         EXISTS (SELECT 1 FROM loans WHERE book_id = ? AND returned_at IS NULL)
         OR EXISTS (SELECT 1 FROM loan_requests WHERE book_id = ? AND status = 'pending') AS has_open_activity`,
    ).bind(c.req.param("id"), c.req.param("id")).first<{ has_open_activity: number }>();
    if (active?.has_open_activity) {
      return c.json({ error: "Não é possível alterar para online enquanto houver solicitação ou empréstimo em andamento." }, 409);
    }
  }
  const book = await updateBook(db, c.req.param("id"), input);
  return book ? c.json(book) : c.json({ error: "Livro não encontrado." }, 404);
});

books.delete("/:id", async (c) => {
  try {
    const db = createRestD1(c.env);
    const id = c.req.param("id");
    const active = await db.prepare(
      `SELECT
         EXISTS (SELECT 1 FROM loans WHERE book_id = ? AND returned_at IS NULL)
         OR EXISTS (SELECT 1 FROM loan_requests WHERE book_id = ? AND status = 'pending') AS has_open_activity`,
    ).bind(id, id).first<{ has_open_activity: number }>();
    if (active?.has_open_activity) {
      return c.json({ error: "Não é possível excluir um livro com solicitação pendente ou empréstimo ativo." }, 409);
    }
    const deleted = await deleteBook(db, id);
    if (!deleted) {
      await writeSystemLog(c.env, { level: "warning", area: "Exclusão de livros", message: "Livro não encontrado durante a exclusão.", statusCode: 404 });
      return c.json({ error: "Livro não encontrado." }, 404);
    }
    return c.body(null, 204);
  } catch (error) {
    await writeSystemLog(c.env, {
      level: "error",
      area: "Exclusão de livros",
      message: "Falha ao excluir livro.",
      technicalDetail: error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ""}` : String(error),
      statusCode: 500,
    });
    throw error;
  }
});

export default books;
