import app from "../src/index.ts";
import type { Env } from "../src/env.ts";

const originalPathParam = "__hono_path";

function requiredEnv(name: string, value: string | undefined): string {
  if (!value?.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function deploymentOrigin(hostname: string | undefined): string | undefined {
  if (!hostname) return undefined;
  return new URL(`https://${hostname}`).origin;
}

function getRuntimeEnv(): Env {
  const isPreview = process.env.VERCEL_ENV === "preview";
  const deploymentUrl = process.env.VERCEL_URL;
  const variable = (name: string) => process.env[name];
  const baseUrl = isPreview
    ? `https://${requiredEnv("VERCEL_URL", deploymentUrl)}`
    : requiredEnv("BETTER_AUTH_URL", variable("BETTER_AUTH_URL"));
  const authSecret = requiredEnv(
    "BETTER_AUTH_SECRET",
    variable("BETTER_AUTH_SECRET"),
  );
  const trustedOrigins = [
    variable("BETTER_AUTH_TRUSTED_ORIGINS"),
    deploymentOrigin(deploymentUrl),
  ].filter((origin): origin is string => Boolean(origin));

  if (authSecret.length < 32) {
    throw new Error("BETTER_AUTH_SECRET must contain at least 32 characters.");
  }

  return {
    ACCOUNT_ID: requiredEnv(
      "ACCOUNT_ID",
      variable("ACCOUNT_ID"),
    ),
    DATABASE_ID: requiredEnv("DATABASE_ID", variable("DATABASE_ID")),
    API_TOKEN: requiredEnv("API_TOKEN", variable("API_TOKEN")),
    BETTER_AUTH_SECRET: authSecret,
    BETTER_AUTH_URL: baseUrl,
    BETTER_AUTH_TRUSTED_ORIGINS: trustedOrigins.join(","),
    // Logs are optional: a Redis outage must not block catalog or auth routes.
    UPSTASH_REDIS_REST_URL: variable("UPSTASH_REDIS_REST_URL"),
    UPSTASH_REDIS_REST_TOKEN: variable("UPSTASH_REDIS_REST_TOKEN"),
    GOOGLE_BOOKS_API_KEY: process.env.GOOGLE_BOOKS_API_KEY,
  };
}

async function restoreOriginalPath(request: Request): Promise<Request> {
  const url = new URL(request.url);
  const originalPath = url.searchParams.get(originalPathParam);
  if (originalPath === null) return request;

  url.searchParams.delete(originalPathParam);
  url.pathname = `/api/${originalPath.replace(/^\/+/, "")}`;
  const method = request.method.toUpperCase();
  const body = method === "GET" || method === "HEAD"
    ? undefined
    : await request.arrayBuffer();

  return new Request(url, {
    method,
    headers: request.headers,
    body,
    redirect: "manual",
  });
}

export default {
  async fetch(request: Request): Promise<Response> {
    const restoredRequest = await restoreOriginalPath(request);
    return app.fetch(restoredRequest, getRuntimeEnv());
  },
};
