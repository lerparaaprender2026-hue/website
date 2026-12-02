import { Hono } from "hono";
import { createAuth } from "../auth.ts";
import { createRedis } from "../cache/redis.ts";
import { migrateLegacySystemLogs } from "../logging.ts";
import type { Env } from "../env.ts";

export interface SystemLog {
  id: string;
  occurred_at: string;
  level: "info" | "warning" | "error";
  area: string;
  message: string;
  category: string;
  origin: string;
  description: string;
  technical_detail: string | null;
  status_code: number | null;
}

const systemLogs = new Hono<{ Bindings: Env }>();
const LOG_INDEX_KEY = "system_logs:recent:v2";
const LOG_RECORD_PREFIX = "system_log:";

systemLogs.use("*", async (c, next) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Autenticação obrigatória." }, 401);
  if (session.user.role !== "admin") return c.json({ error: "Acesso administrativo obrigatório." }, 403);
  await next();
});

systemLogs.get("/", async (c) => {
  const redis = createRedis(c.env);
  if (!redis) return c.json([]);
  try {
    await migrateLegacySystemLogs(redis);
    const ids = await redis.lrange<string>(LOG_INDEX_KEY, 0, 299);
    if (ids.length === 0) return c.json([]);
    const records = await redis.mget<(SystemLog | string | null)[]>(
      ...ids.map((id) => `${LOG_RECORD_PREFIX}${id}`),
    );
    const logs: SystemLog[] = records
      .filter((record): record is SystemLog | string => record !== null)
      .map((record) => typeof record === "string" ? JSON.parse(record) : record)
      .filter((record): record is SystemLog => Boolean(record?.id));
    return c.json(logs);
  } catch {
    return c.json([]);
  }
});

export default systemLogs;
