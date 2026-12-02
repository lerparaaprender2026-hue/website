import { Hono } from "hono";
import { createAuth } from "../auth.ts";
import { createRestD1 } from "../db/rest-d1.ts";
import { writeSystemLog } from "../logging.ts";
import type { Env } from "../env.ts";
import { isValidDegree } from "../../shared/degree.ts";

type LoanActor = { id: string; name: string; role: "admin" | "user"; degree: number; degreeIsValid: boolean };
type LoanContext = { Bindings: Env; Variables: { actor: LoanActor } };
type LoanRequestRow = {
  id: string;
  book_id: string;
  book_title: string;
  book_image_url: string | null;
  user_id: string;
  requester_name: string;
  requested_at: string;
  status: "pending" | "approved" | "rejected";
  decided_by: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  loan_id: string | null;
};
type LoanRow = {
  id: string;
  request_id: string;
  book_id: string;
  book_title: string;
  user_id: string;
  borrower_name: string;
  approved_by: string;
  approved_by_name: string;
  checked_out_at: string;
  due_at: string;
  return_requested_at: string | null;
  returned_at: string | null;
  returned_by: string | null;
  returned_by_name: string | null;
  days_late: number;
  fine_daily_cents: number;
  fine_cents: number;
  book_image_url: string | null;
};

const loans = new Hono<LoanContext>();

function loanSelect(filter: string) {
  return `WITH loan_dates AS (
     SELECT l.*,
       CASE WHEN l.returned_at IS NULL
         THEN MAX(0, CAST(julianday(date('now')) - julianday(date(l.due_at)) AS INTEGER))
         ELSE COALESCE(l.days_late, 0)
       END AS calculated_days_late
     FROM loans l ${filter}
   )
   SELECT id, request_id, book_id, book_title, user_id, borrower_name,
     approved_by, approved_by_name, checked_out_at, due_at,
     return_requested_at, returned_at, returned_by, returned_by_name,
     CASE WHEN returned_at IS NULL
       THEN calculated_days_late ELSE COALESCE(days_late, 0)
     END AS days_late,
     CASE WHEN returned_at IS NULL
       THEN COALESCE((SELECT CAST(value AS INTEGER) FROM library_settings WHERE key = 'loan_fine_daily_cents'), 100)
       ELSE COALESCE(fine_daily_cents, 100)
     END AS fine_daily_cents,
     CASE WHEN returned_at IS NULL
       THEN calculated_days_late * COALESCE((SELECT CAST(value AS INTEGER) FROM library_settings WHERE key = 'loan_fine_daily_cents'), 100)
       ELSE COALESCE(fine_cents, 0)
     END AS fine_cents,
     (SELECT image_url FROM books WHERE books.id = loan_dates.book_id) AS book_image_url
   FROM loan_dates
   ORDER BY checked_out_at DESC`;
}

loans.use("*", async (c, next) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) {
    await writeSystemLog(c.env, {
      level: "warning",
      area: "Empréstimos",
      message: "Uma solicitação de empréstimo foi feita sem autenticação.",
      statusCode: 401,
    });
    return c.json({ error: "Autenticação obrigatória." }, 401);
  }

  const db = createRestD1(c.env);
  const actor = await db
    .prepare("SELECT id, name, role, degree FROM user WHERE id = ?")
    .bind(session.user.id)
    .first<{ id: string; name: string; role: "admin" | "user"; degree: number }>();
  if (!actor || (actor.role !== "admin" && actor.role !== "user")) {
    await writeSystemLog(c.env, {
      level: "warning",
      area: "Empréstimos",
      message: "Um usuário sem papel válido tentou acessar os empréstimos.",
      statusCode: 403,
    });
    return c.json({ error: "Acesso não autorizado." }, 403);
  }
  const storedDegree = Number(actor.degree);
  const degreeIsValid = isValidDegree(storedDegree);
  if (!degreeIsValid) {
    await writeSystemLog(c.env, {
      level: "warning",
      area: "Empréstimos",
      message: "O grau inválido de um cadastro foi tratado como grau 0.",
      technicalDetail: `Usuário ${actor.id}; valor inválido no cadastro.`,
      statusCode: 409,
    });
  }
  c.set("actor", { ...actor, degree: degreeIsValid ? storedDegree : 0, degreeIsValid });
  await next();
  if ([400, 403, 404, 409].includes(c.res.status)) {
    const statusCode = c.res.status;
    await writeSystemLog(c.env, {
      level: statusCode >= 500 ? "error" : "warning",
      area: loanErrorArea(c.req.path),
      message: loanRejectionMessage(statusCode),
      technicalDetail: `${c.req.method} ${c.req.path}; resposta ${statusCode}.`,
      statusCode,
    });
  }
});

loans.get("/history/users/:userId", async (c) => {
  const actor = c.get("actor");
  const userId = c.req.param("userId");
  if (actor.role !== "admin" && actor.id !== userId) {
    return c.json({ error: "Você só pode consultar seu próprio histórico." }, 403);
  }

  const db = createRestD1(c.env);
  const [user, result] = await Promise.all([
    db.prepare("SELECT id, name FROM user WHERE id = ?").bind(userId).first<{ id: string; name: string }>(),
    db.prepare(loanSelect("WHERE user_id = ?")).bind(userId).all<LoanRow>(),
  ]);
  return c.json({
    user: { id: userId, name: user?.name ?? result.results[0]?.borrower_name ?? "Usuário removido" },
    loans: result.results,
  });
});

loans.get("/history/books/:bookId", async (c) => {
  const actor = c.get("actor");
  const bookId = c.req.param("bookId");
  const db = createRestD1(c.env);
  const book = await db.prepare("SELECT id, minimum_degree FROM books WHERE id = ?")
    .bind(bookId).first<{ id: string; minimum_degree: number }>();
  if (!book) return c.json({ error: "Livro não encontrado." }, 404);
  if (actor.role !== "admin" && (
    !isValidDegree(Number(book.minimum_degree)) ||
    Number(book.minimum_degree) > actor.degree
  )) {
    return c.json({ error: "Seu grau não permite consultar o histórico deste livro." }, 403);
  }

  const filter = actor.role === "admin"
    ? "WHERE book_id = ?"
    : "WHERE book_id = ? AND user_id = ?";
  const params = actor.role === "admin" ? [bookId] : [bookId, actor.id];
  const result = await db.prepare(loanSelect(filter)).bind(...params).all<LoanRow>();
  return c.json({ loans: result.results });
});

loans.get("/", async (c) => {
  const actor = c.get("actor");
  const db = createRestD1(c.env);
  const userFilter = actor.role === "admin" ? "" : "WHERE user_id = ?";
  const userParams = actor.role === "admin" ? [] : [actor.id];
  const visibleBookFilter = actor.role === "admin" ? "" : "AND b.minimum_degree <= ?";
  const availabilityParams = actor.role === "admin" ? [] : [actor.degree];

  const [requestResult, loanResult, availabilityResult] = await Promise.all([
    db.prepare(
      `SELECT id, book_id, book_title,
              (SELECT image_url FROM books WHERE books.id = loan_requests.book_id) AS book_image_url,
              user_id, requester_name, requested_at,
              status, decided_by, decided_by_name, decided_at, loan_id
       FROM loan_requests ${userFilter}
       ORDER BY requested_at DESC`,
    ).bind(...userParams).all<LoanRequestRow>(),
    db.prepare(
      loanSelect(userFilter),
    ).bind(...userParams).all<LoanRow>(),
    db.prepare(
      `SELECT b.id AS book_id,
         CASE
           WHEN EXISTS (SELECT 1 FROM loans l WHERE l.book_id = b.id AND l.returned_at IS NULL) THEN 'borrowed'
           WHEN EXISTS (SELECT 1 FROM loan_requests r WHERE r.book_id = b.id AND r.status = 'pending') THEN 'pending'
           ELSE 'available'
         END AS state
       FROM books b
       WHERE b.format = 'physical' ${visibleBookFilter}
       ORDER BY b.id`,
    ).bind(...availabilityParams).all<{ book_id: string; state: "available" | "pending" | "borrowed" }>(),
  ]);

  return c.json({
    requests: requestResult.results,
    loans: loanResult.results,
    availability: availabilityResult.results,
  });
});

loans.post("/requests", async (c) => {
  const actor = c.get("actor");
  if (actor.role !== "user") {
    return c.json({ error: "Administradores não podem solicitar nem reservar livros." }, 403);
  }

  let body: unknown;
  try { body = await c.req.json(); } catch { body = null; }
  const bookId = body && typeof body === "object" ? (body as Record<string, unknown>).bookId : null;
  if (typeof bookId !== "string" || !bookId.trim()) {
    return c.json({ error: "Selecione um livro para solicitar." }, 400);
  }

  const db = createRestD1(c.env);
  const book = await db.prepare("SELECT id, title, format, minimum_degree FROM books WHERE id = ?")
    .bind(bookId).first<{ id: string; title: string; format: string; minimum_degree: number }>();
  if (!book) return c.json({ error: "Livro não encontrado." }, 404);
  if (book.format !== "physical") {
    return c.json({ error: "Somente livros físicos podem ser emprestados." }, 400);
  }
  if (!actor.degreeIsValid) {
    return c.json({ error: "O grau do seu cadastro está inválido. Peça a uma administradora para corrigir seu perfil." }, 409);
  }
  const minimumDegree = Number(book.minimum_degree);
  if (!isValidDegree(minimumDegree)) {
    return c.json({ error: "O grau mínimo deste livro está inválido. Peça a uma administradora para corrigir o cadastro." }, 409);
  }
  if (actor.degree < minimumDegree) {
    return c.json({ error: "Você não possui grau suficiente para solicitar este livro." }, 403);
  }

  const ownPending = await db.prepare(
    "SELECT id FROM loan_requests WHERE book_id = ? AND user_id = ? AND status = 'pending'",
  ).bind(bookId, actor.id).first();
  if (ownPending) return c.json({ error: "Você já possui uma solicitação pendente para este livro." }, 409);

  const ownActive = await db.prepare(
    "SELECT id FROM loans WHERE book_id = ? AND user_id = ? AND returned_at IS NULL",
  ).bind(bookId, actor.id).first();
  if (ownActive) return c.json({ error: "Você já está com este livro emprestado." }, 409);

  const active = await db.prepare(
    "SELECT id FROM loans WHERE book_id = ? AND returned_at IS NULL",
  ).bind(bookId).first();
  if (active) return c.json({ error: "Este livro já está emprestado." }, 409);

  const pending = await db.prepare(
    "SELECT id FROM loan_requests WHERE book_id = ? AND status = 'pending'",
  ).bind(bookId).first();
  if (pending) return c.json({ error: "Este livro está aguardando aprovação de outra solicitação." }, 409);

  try {
    const result = await db.prepare(
      `INSERT INTO loan_requests (id, book_id, book_title, user_id, requester_name)
       SELECT ?, b.id, b.title, u.id, u.name
       FROM books b JOIN user u ON u.id = ?
       WHERE b.id = ?
         AND b.format = 'physical'
         AND typeof(u.degree) = 'integer'
         AND u.degree BETWEEN 0 AND 33
         AND u.role = 'user'
         AND typeof(b.minimum_degree) = 'integer'
         AND b.minimum_degree BETWEEN 0 AND 33
         AND u.degree = ?
         AND u.degree >= b.minimum_degree
         AND NOT EXISTS (SELECT 1 FROM loans l WHERE l.book_id = b.id AND l.returned_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM loan_requests r WHERE r.book_id = b.id AND r.status = 'pending')`,
    ).bind(crypto.randomUUID(), actor.id, bookId, actor.degree).run();

    if ((result.meta.changes ?? 0) === 0) {
      return c.json({ error: "Este livro não está mais disponível para solicitação." }, 409);
    }
  } catch (error) {
    if (error instanceof Error &&
      (error.message.includes("idx_loan_requests_one_pending_per_book") ||
        error.message.includes("UNIQUE constraint failed: loan_requests.book_id"))) {
      return c.json({ error: "Este livro está aguardando aprovação de outra solicitação." }, 409);
    }
    throw error;
  }

  await writeSystemLog(c.env, {
    level: "info",
    area: "Empréstimos",
    message: "Uma solicitação de empréstimo foi enviada.",
    technicalDetail: `Usuário ${actor.id}; livro ${book.id}.`,
  });
  return c.json({ message: "Solicitação enviada com sucesso!" }, 201);
});

loans.post("/requests/:id/decision", async (c) => {
  const actor = c.get("actor");
  if (actor.role !== "admin") {
    return c.json({ error: "Apenas administradores podem decidir solicitações." }, 403);
  }

  let body: unknown;
  try { body = await c.req.json(); } catch { body = null; }
  const decision = body && typeof body === "object" ? (body as Record<string, unknown>).decision : null;
  if (decision !== "approve" && decision !== "reject") {
    return c.json({ error: "Escolha aprovar ou recusar a solicitação." }, 400);
  }

  const db = createRestD1(c.env);
  const id = c.req.param("id");
  if (decision === "reject") {
    const result = await db.prepare(
      `UPDATE loan_requests
       SET status = 'rejected', decided_by = ?, decided_by_name = ?, decided_at = datetime('now')
       WHERE id = ? AND status = 'pending'`,
    ).bind(actor.id, actor.name, id).run();
    if ((result.meta.changes ?? 0) === 0) {
      const current = await db.prepare("SELECT status FROM loan_requests WHERE id = ?").bind(id).first<{ status: string }>();
      return current
        ? c.json({ error: "Esta solicitação já foi decidida." }, 409)
        : c.json({ error: "Solicitação não encontrada." }, 404);
    }
    await writeSystemLog(c.env, {
      level: "info",
      area: "Empréstimos",
      message: "Uma solicitação de empréstimo foi recusada.",
      technicalDetail: `Solicitação ${id}; administrador ${actor.id}.`,
    });
    return c.json({ message: "Solicitação recusada." });
  }

  const blockReason = await getApprovalBlockReason(db, id);
  if (blockReason) return c.json({ error: blockReason.message }, blockReason.status);

  try {
    const result = await db.prepare(
      `UPDATE loan_requests
       SET status = 'approved', decided_by = ?, decided_by_name = ?,
           decided_at = datetime('now'), loan_id = ?
       WHERE id = ? AND status = 'pending'
         AND EXISTS (
           SELECT 1
           FROM books b JOIN user borrower ON borrower.id = loan_requests.user_id
           WHERE b.id = loan_requests.book_id
             AND b.format = 'physical'
             AND borrower.role = 'user'
             AND typeof(b.minimum_degree) = 'integer'
             AND b.minimum_degree BETWEEN 0 AND 33
             AND typeof(borrower.degree) = 'integer'
             AND borrower.degree BETWEEN 0 AND 33
             AND borrower.degree >= b.minimum_degree
             AND NOT EXISTS (
               SELECT 1 FROM loans active
               WHERE active.book_id = b.id AND active.returned_at IS NULL
             )
         )`,
    ).bind(actor.id, actor.name, crypto.randomUUID(), id).run();
    if ((result.meta.changes ?? 0) === 0) {
      const reason = await getApprovalBlockReason(db, id);
      return c.json({ error: reason?.message ?? "Esta solicitação já foi decidida." }, reason?.status ?? 409);
    }
  } catch (error) {
    if (error instanceof Error &&
      (error.message.includes("idx_loans_one_active_per_book") ||
        error.message.includes("UNIQUE constraint failed: loans.book_id"))) {
      return c.json({ error: "Este livro já está emprestado." }, 409);
    }
    throw error;
  }

  await writeSystemLog(c.env, {
    level: "info",
    area: "Empréstimos",
    message: "Uma solicitação foi aprovada e o empréstimo iniciado.",
    technicalDetail: `Solicitação ${id}; administrador ${actor.id}.`,
  });
  return c.json({ message: "Empréstimo aprovado." });
});

loans.post("/:id/return-request", async (c) => {
  const actor = c.get("actor");
  const db = createRestD1(c.env);
  const id = c.req.param("id");
  const result = await db.prepare(
    `UPDATE loans SET return_requested_at = datetime('now')
     WHERE id = ? AND user_id = ? AND returned_at IS NULL AND return_requested_at IS NULL`,
  ).bind(id, actor.id).run();
  if ((result.meta.changes ?? 0) === 0) {
    const current = await db.prepare(
      "SELECT return_requested_at, returned_at FROM loans WHERE id = ? AND user_id = ?",
    ).bind(id, actor.id).first<{ return_requested_at: string | null; returned_at: string | null }>();
    if (!current) return c.json({ error: "Empréstimo não encontrado." }, 404);
    if (current.returned_at) return c.json({ error: "Este empréstimo já foi encerrado." }, 409);
    return c.json({ error: "A devolução deste livro já foi solicitada." }, 409);
  }

  await writeSystemLog(c.env, {
    level: "info",
    area: "Empréstimos",
    message: "Um usuário solicitou a devolução de um livro.",
    technicalDetail: `Empréstimo ${id}; usuário ${actor.id}.`,
  });
  return c.json({ message: "Solicitação de devolução enviada." });
});

loans.post("/:id/return-confirmation", async (c) => {
  const actor = c.get("actor");
  if (actor.role !== "admin") {
    return c.json({ error: "Apenas administradores podem confirmar devoluções." }, 403);
  }

  const db = createRestD1(c.env);
  const id = c.req.param("id");
  const result = await db.prepare(
    `UPDATE loans
     SET returned_at = datetime('now'),
         returned_by = ?,
         returned_by_name = ?,
         days_late = MAX(0, CAST(julianday(date('now')) - julianday(date(due_at)) AS INTEGER)),
         fine_daily_cents = COALESCE((SELECT CAST(value AS INTEGER) FROM library_settings WHERE key = 'loan_fine_daily_cents'), 100),
         fine_cents = MAX(0, CAST(julianday(date('now')) - julianday(date(due_at)) AS INTEGER))
           * COALESCE((SELECT CAST(value AS INTEGER) FROM library_settings WHERE key = 'loan_fine_daily_cents'), 100)
     WHERE id = ? AND returned_at IS NULL
     `,
  ).bind(actor.id, actor.name, id).run();
  if ((result.meta.changes ?? 0) === 0) {
    const current = await db.prepare(
      "SELECT returned_at FROM loans WHERE id = ?",
    ).bind(id).first<{ returned_at: string | null }>();
    if (!current) return c.json({ error: "Empréstimo não encontrado." }, 404);
    return c.json({ error: current.returned_at ? "Este empréstimo já foi encerrado." : "Não foi possível registrar a devolução. Atualize os empréstimos e tente novamente." }, 409);
  }

  await writeSystemLog(c.env, {
    level: "info",
    area: "Empréstimos",
    message: "Um administrador confirmou a devolução de um livro.",
    technicalDetail: `Empréstimo ${id}; administrador ${actor.id}.`,
  });
  return c.json({ message: "Devolução confirmada." });
});

async function getApprovalBlockReason(
  db: ReturnType<typeof createRestD1>,
  requestId: string,
): Promise<{ status: 404 | 409; message: string } | null> {
  const request = await db.prepare(
    `SELECT r.status, b.format, b.minimum_degree, u.degree, u.role,
       EXISTS (SELECT 1 FROM loans l WHERE l.book_id = r.book_id AND l.returned_at IS NULL) AS has_active_loan
     FROM loan_requests r
     LEFT JOIN books b ON b.id = r.book_id
     LEFT JOIN user u ON u.id = r.user_id
     WHERE r.id = ?`,
  ).bind(requestId).first<{
    status: string;
    format: string | null;
    minimum_degree: number | null;
    degree: number | null;
    role: string | null;
    has_active_loan: number;
  }>();
  if (!request) return { status: 404, message: "Solicitação não encontrada." };
  if (request.status !== "pending") return { status: 409, message: "Esta solicitação já foi decidida." };
  if (request.format !== "physical") return { status: 409, message: "Somente livros físicos podem ser emprestados." };
  if (request.role !== "user") {
    return { status: 409, message: "Somente usuários comuns podem receber empréstimos." };
  }
  if (request.degree === null || !isValidDegree(Number(request.degree))) {
    return { status: 409, message: "O grau do cadastro do usuário está inválido. Corrija o cadastro antes de aprovar." };
  }
  if (request.minimum_degree === null || !isValidDegree(Number(request.minimum_degree))) {
    return { status: 409, message: "O grau mínimo do livro está inválido. Corrija o cadastro antes de aprovar." };
  }
  if (Number(request.degree) < Number(request.minimum_degree)) {
    return { status: 409, message: "O usuário não possui mais grau suficiente para este livro." };
  }
  if (request.has_active_loan) return { status: 409, message: "Este livro já está emprestado." };
  return null;
}

function loanErrorArea(path: string) {
  if (path.endsWith("/return-confirmation")) return "Confirmação de devolução";
  if (path.endsWith("/return-request")) return "Solicitação de devolução";
  if (path.includes("/decision")) return "Decisão de solicitação";
  if (path.endsWith("/requests")) return "Solicitação de empréstimo";
  return "Consulta de empréstimos";
}

function loanRejectionMessage(status: number) {
  if (status === 403) return "Uma operação foi bloqueada por permissão ou por grau insuficiente.";
  if (status === 404) return "Uma solicitação, um livro ou um empréstimo não foi encontrado.";
  if (status === 409) return "Uma operação foi impedida por solicitação duplicada ou indisponibilidade.";
  return "Uma operação de empréstimo foi rejeitada por dados inválidos.";
}

export default loans;
