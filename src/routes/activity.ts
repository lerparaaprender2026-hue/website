import { Hono } from "hono";
import { createAuth } from "../auth.ts";
import type { Env } from "../env.ts";
import { createRestD1 } from "../db/rest-d1.ts";

export interface ActivityLog {
  id: string;
  actor_id: string;
  actor_name: string;
  action: string;
  target: string;
  detail: string | null;
  created_at: string;
}

const activity = new Hono<{ Bindings: Env }>();

activity.use("*", async (c, next) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Autenticação obrigatória." }, 401);
  if (session.user.role !== "admin") return c.json({ error: "Apenas administradores podem consultar os registros." }, 403);
  await next();
});

activity.get("/", async (c) => {
  const result = await createRestD1(c.env)
    .prepare("SELECT * FROM activity_log ORDER BY created_at DESC, id DESC LIMIT 200")
    .all<ActivityLog>();
  return c.json(result.results);
});

export default activity;
