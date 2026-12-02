import { Hono } from "hono";
import { createAuth } from "../auth.ts";
import { createRestD1 } from "../db/rest-d1.ts";
import type { Env } from "../env.ts";

const settings = new Hono<{ Bindings: Env }>();

settings.use("*", async (c, next) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Autenticação obrigatória." }, 401);
  if (c.req.method !== "GET" && session?.user.role !== "admin") {
    return c.json({ error: "Apenas administradores podem alterar as configurações." }, 403);
  }
  await next();
});

settings.get("/", async (c) => {
  const db = createRestD1(c.env);
  return c.json(await readSettings(db));
});

settings.put("/", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object") {
    return c.json({ error: "Configuração inválida." }, 400);
  }
  const libraryName = (body as Record<string, unknown>).libraryName;
  if (libraryName !== undefined && (typeof libraryName !== "string" || !libraryName.trim() || libraryName.trim().length > 60)) {
    return c.json({ error: "Informe um nome da biblioteca com até 60 caracteres." }, 400);
  }
  const defaultCoverUrl = (body as Record<string, unknown>).defaultCoverUrl;
  if (defaultCoverUrl !== undefined) {
    if (typeof defaultCoverUrl !== "string") return c.json({ error: "URL da capa padrão inválida." }, 400);
    const trimmed = defaultCoverUrl.trim();
    if (trimmed) {
      try {
        const url = new URL(trimmed);
        if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
      } catch {
        return c.json({ error: "Informe uma URL válida para a capa padrão." }, 400);
      }
    }
  }
  const loanDurationDays = (body as Record<string, unknown>).loanDurationDays;
  if (loanDurationDays !== undefined &&
    (typeof loanDurationDays !== "number" || !Number.isInteger(loanDurationDays) || loanDurationDays < 1 || loanDurationDays > 365)) {
    return c.json({ error: "O prazo do empréstimo deve ser um número inteiro entre 1 e 365 dias." }, 400);
  }
  const dailyFineAmount = (body as Record<string, unknown>).dailyFineAmount;
  if (dailyFineAmount !== undefined &&
    (typeof dailyFineAmount !== "number" ||
      !Number.isFinite(dailyFineAmount) ||
      dailyFineAmount < 0 ||
      !Number.isSafeInteger(Math.round(dailyFineAmount * 100)) ||
      Math.abs(dailyFineAmount * 100 - Math.round(dailyFineAmount * 100)) > 1e-8)) {
    return c.json({ error: "Informe uma multa diária válida, com até duas casas decimais." }, 400);
  }
  if (libraryName === undefined && defaultCoverUrl === undefined &&
    loanDurationDays === undefined && dailyFineAmount === undefined) {
    return c.json({ error: "Nenhuma configuração válida foi informada." }, 400);
  }

  const db = createRestD1(c.env);
  if (typeof libraryName === "string") {
    await db.prepare("INSERT INTO library_settings (key, value, updated_at) VALUES ('library_name', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(libraryName.trim()).run();
  }
  if (typeof defaultCoverUrl === "string") {
    await db.prepare("INSERT INTO library_settings (key, value, updated_at) VALUES ('default_cover_url', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(defaultCoverUrl.trim()).run();
  }
  if (typeof loanDurationDays === "number") {
    await db.prepare("INSERT INTO library_settings (key, value, updated_at) VALUES ('loan_duration_days', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(String(loanDurationDays)).run();
  }
  if (typeof dailyFineAmount === "number") {
    const cents = Math.round(dailyFineAmount * 100);
    await db.prepare("INSERT INTO library_settings (key, value, updated_at) VALUES ('loan_fine_daily_cents', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(String(cents)).run();
  }
  return c.json(await readSettings(db));
});

async function readSettings(db: ReturnType<typeof createRestD1>) {
  const rows = await db.prepare(
    "SELECT key, value FROM library_settings WHERE key IN ('library_name', 'default_cover_url', 'loan_duration_days', 'loan_fine_daily_cents')",
  ).all<{ key: string; value: string }>();
  const values = new Map(rows.results.map((row) => [row.key, row.value]));
  const loanDurationDays = Number(values.get("loan_duration_days") ?? "30");
  const dailyFineCents = Number(values.get("loan_fine_daily_cents") ?? "100");
  return {
    libraryName: values.get("library_name") || "Acervo",
    defaultCoverUrl: values.get("default_cover_url") || "",
    loanDurationDays: Number.isInteger(loanDurationDays) && loanDurationDays > 0 ? loanDurationDays : 30,
    dailyFineAmount: Number.isSafeInteger(dailyFineCents) && dailyFineCents >= 0 ? dailyFineCents / 100 : 1,
  };
}

export default settings;
