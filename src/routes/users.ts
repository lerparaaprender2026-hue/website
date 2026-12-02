import { Hono } from "hono";
import { createAuth } from "../auth.ts";
import { createRestD1 } from "../db/rest-d1.ts";
import type { Env } from "../env.ts";
import { writeSystemLog } from "../logging.ts";
import { isValidDegree } from "../../shared/degree.ts";

const users = new Hono<{ Bindings: Env }>();

function normalizeBrazilianPhone(value: unknown): { phone: string | null; error: string | null } {
  if (value === null || value === undefined || value === "") {
    return { phone: null, error: null };
  }
  if (typeof value !== "string") {
    return { phone: null, error: "Informe um número de telefone válido." };
  }
  const digits = value.replace(/\D/g, "");
  if (digits.length !== 10 && digits.length !== 11) {
    return { phone: null, error: "Informe um telefone brasileiro com DDD e 10 ou 11 dígitos." };
  }
  const ddd = Number(digits.slice(0, 2));
  if (ddd < 11 || ddd > 99) {
    return { phone: null, error: "Informe um DDD brasileiro válido." };
  }
  if (digits.length === 11 && digits[2] !== "9") {
    return { phone: null, error: "Telefone celular deve conter o nono dígito após o DDD." };
  }
  const subscriber = digits.slice(2);
  if (digits.length === 10 && !/^[2-9]\d{7}$/.test(subscriber)) {
    return { phone: null, error: "Informe um telefone fixo válido." };
  }
  if (digits.length === 11 && !/^9\d{8}$/.test(subscriber)) {
    return { phone: null, error: "Informe um celular válido." };
  }
  const formatted = digits.length === 11
    ? `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`
    : `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return { phone: formatted, error: null };
}

users.put("/me/phone", async (c) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Autenticação obrigatória." }, 401);
  let body: unknown;
  try { body = await c.req.json(); } catch { body = null; }
  const result = normalizeBrazilianPhone(body && typeof body === "object"
    ? (body as Record<string, unknown>).phone
    : null);
  if (result.error) {
    await writeSystemLog(c.env, { level: "warning", area: "Perfil do usuário", message: result.error, statusCode: 400 });
    return c.json({ error: result.error }, 400);
  }
  await createRestD1(c.env)
    .prepare("UPDATE user SET phone = ?, updated_at = ? WHERE id = ?")
    .bind(result.phone, Date.now(), session.user.id)
    .run();
  return c.json({ phone: result.phone });
});

users.use("*", async (c, next) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Autenticação obrigatória." }, 401);
  if (session.user.role !== "admin") {
    return c.json({ error: "Apenas administradores podem gerenciar pessoas." }, 403);
  }
  await next();
});

users.put("/:id/phone", async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { body = null; }
  const result = normalizeBrazilianPhone(body && typeof body === "object"
    ? (body as Record<string, unknown>).phone
    : null);
  if (result.error) {
    await writeSystemLog(c.env, { level: "warning", area: "Gerenciamento de usuários", message: result.error, statusCode: 400 });
    return c.json({ error: result.error }, 400);
  }
  const db = createRestD1(c.env);
  const id = c.req.param("id");
  const current = await db.prepare("SELECT id FROM user WHERE id = ?").bind(id).first();
  if (!current) return c.json({ error: "Pessoa não encontrada." }, 404);
  await db.prepare("UPDATE user SET phone = ?, updated_at = ? WHERE id = ?")
    .bind(result.phone, Date.now(), id)
    .run();
  return c.json({ id, phone: result.phone });
});

users.put("/:id/role", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    body = null;
  }
  const role = body && typeof body === "object" ? (body as Record<string, unknown>).role : null;
  if (role !== "admin" && role !== "user") {
    return c.json({ error: "Papel inválido." }, 400);
  }

  const db = createRestD1(c.env);
  const id = c.req.param("id");
  const current = await db.prepare("SELECT id, role FROM user WHERE id = ?").bind(id).first<{ id: string; role: string }>();
  if (!current) return c.json({ error: "Pessoa não encontrada." }, 404);
  if (current.role === "admin" && role === "user") {
    const result = await db.prepare("SELECT count(*) AS total FROM user WHERE role = 'admin'").first<{ total: number }>();
    if ((result?.total ?? 0) <= 1) {
      return c.json({ error: "Mantenha pelo menos uma conta administradora." }, 400);
    }
  }

  if (current.role !== "admin" && role === "admin") {
    const promotion = await db.prepare(
      `UPDATE user
       SET role = 'admin', updated_at = ?
       WHERE id = ? AND role = 'user'
         AND NOT EXISTS (
           SELECT 1 FROM loans
           WHERE loans.user_id = user.id AND loans.returned_at IS NULL
         )
         AND NOT EXISTS (
           SELECT 1 FROM loan_requests
           WHERE loan_requests.user_id = user.id AND loan_requests.status = 'pending'
         )`,
    ).bind(Date.now(), id).run();
    if ((promotion.meta.changes ?? 0) === 0) {
      const state = await db.prepare(
        `SELECT role,
           EXISTS (
             SELECT 1 FROM loans
             WHERE loans.user_id = user.id AND loans.returned_at IS NULL
           ) AS has_active_loan,
           EXISTS (
             SELECT 1 FROM loan_requests
             WHERE loan_requests.user_id = user.id AND loan_requests.status = 'pending'
           ) AS has_pending_request
         FROM user WHERE id = ?`,
      ).bind(id).first<{ role: string; has_active_loan: number; has_pending_request: number }>();
      if (!state) return c.json({ error: "Pessoa não encontrada." }, 404);
      if (state.role === "admin") return c.json({ id, role: "admin" });
      if (state.has_active_loan) {
        return c.json({ error: "A pessoa precisa devolver todos os livros emprestados antes de se tornar administradora." }, 409);
      }
      if (state.has_pending_request) {
        return c.json({ error: "Resolva as solicitações de empréstimo pendentes antes de promover a pessoa a administradora." }, 409);
      }
      return c.json({ error: "Não foi possível alterar a função. Atualize a lista e tente novamente." }, 409);
    }
    return c.json({ id, role: "admin" });
  }

  await db.prepare("UPDATE user SET role = ?, updated_at = ? WHERE id = ?")
    .bind(role, Date.now(), id)
    .run();
  return c.json({ id, role });
});

users.put("/:id/degree", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    body = null;
  }
  const degree = body && typeof body === "object" ? (body as Record<string, unknown>).degree : null;
  if (!isValidDegree(degree)) {
    await writeSystemLog(c.env, { level: "warning", area: "Gerenciamento de usuários", message: "Tentativa de definir grau inválido.", statusCode: 400 });
    return c.json({ error: "O grau deve estar entre 0 e 33." }, 400);
  }
  const db = createRestD1(c.env);
  const id = c.req.param("id");
  const current = await db.prepare("SELECT id FROM user WHERE id = ?").bind(id).first();
  if (!current) return c.json({ error: "Pessoa não encontrada." }, 404);
  await db.prepare("UPDATE user SET degree = ?, updated_at = ? WHERE id = ?")
    .bind(degree, Date.now(), id)
    .run();
  return c.json({ id, degree });
});

export default users;
