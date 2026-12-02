import type { Redis } from "@upstash/redis";
import { createRedis } from "./cache/redis.ts";
import type { Env } from "./env.ts";

const LOG_INDEX_KEY = "system_logs:recent:v2";
const LEGACY_LOG_INDEX_KEY = "system_logs:recent";
const LOG_RECORD_PREFIX = "system_log:";
const LOG_TTL_SECONDS = 7 * 24 * 60 * 60;
const STORAGE_VERSION_KEY = "system_logs:storage_version";
const MIGRATION_LOCK_KEY = "system_logs:storage_migration_lock";

export async function migrateLegacySystemLogs(redis: Redis): Promise<void> {
  if (await redis.get<string>(STORAGE_VERSION_KEY) === "v2") return;
  const lock = await redis.set(MIGRATION_LOCK_KEY, "1", { ex: 60, nx: true });
  if (!lock) return;

  try {
    if (await redis.get<string>(STORAGE_VERSION_KEY) === "v2") return;
    const legacy = await redis.lrange<unknown>(LEGACY_LOG_INDEX_KEY, 0, 299);
    const now = Date.now();
    const records = legacy
      .map(parseLegacyLog)
      .filter((record): record is NonNullable<typeof record> => record !== null)
      .map((record) => ({
        record,
        remainingTtl: Math.ceil((Date.parse(record.occurred_at) + LOG_TTL_SECONDS * 1000 - now) / 1000),
      }))
      .filter((entry) => Number.isFinite(entry.remainingTtl) && entry.remainingTtl > 0);

    if (records.length > 0) {
      const pipeline = redis.pipeline();
      for (const { record, remainingTtl } of records) {
        pipeline.set(`${LOG_RECORD_PREFIX}${record.id}`, record, { ex: remainingTtl });
      }
      pipeline.rpush(LOG_INDEX_KEY, ...records.map(({ record }) => record.id));
      pipeline.ltrim(LOG_INDEX_KEY, 0, 299);
      pipeline.expire(LOG_INDEX_KEY, LOG_TTL_SECONDS);
      await pipeline.exec();
    }

    await redis.del(LEGACY_LOG_INDEX_KEY);
    await redis.set(STORAGE_VERSION_KEY, "v2", { ex: LOG_TTL_SECONDS });
  } finally {
    await redis.del(MIGRATION_LOCK_KEY);
  }
}

export async function writeSystemLog(
  env: Env,
  input: {
    level: "info" | "warning" | "error";
    area: string;
    message: string;
    technicalDetail?: string;
    statusCode?: number;
  },
): Promise<void> {
  const redis = createRedis(env);
  if (!redis) return;
  try {
    await migrateLegacySystemLogs(redis);
    const record = {
      id: crypto.randomUUID(),
      occurred_at: new Date().toISOString(),
      level: input.level,
      category: input.area.slice(0, 100),
      origin: input.area.slice(0, 100),
      description: input.message.slice(0, 500),
      area: input.area.slice(0, 100),
      message: input.message.slice(0, 500),
      technical_detail: input.technicalDetail?.slice(0, 4000) ?? null,
      status_code: input.statusCode ?? null,
    };
    await redis.set(`${LOG_RECORD_PREFIX}${record.id}`, record, { ex: LOG_TTL_SECONDS });
    await redis.lpush(LOG_INDEX_KEY, record.id);
    await redis.ltrim(LOG_INDEX_KEY, 0, 299);
    await redis.expire(LOG_INDEX_KEY, LOG_TTL_SECONDS);
  } catch {
    // Logging must never affect the availability of the main application.
  }
}

function parseLegacyLog(value: unknown): {
  id: string;
  occurred_at: string;
  [key: string]: unknown;
} | null {
  let record = value;
  if (typeof value === "string") {
    try { record = JSON.parse(value); } catch { return null; }
  }
  if (!record || typeof record !== "object") return null;
  const legacy = record as Record<string, unknown>;
  if (typeof legacy.id !== "string" || typeof legacy.occurred_at !== "string") return null;
  return legacy as { id: string; occurred_at: string; [key: string]: unknown };
}
