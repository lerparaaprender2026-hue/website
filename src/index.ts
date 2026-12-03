import { Hono } from "hono";
import { createAuth } from "./auth.ts";
import books from "./routes/books.ts";
import loans from "./routes/loans.ts";
import activity from "./routes/activity.ts";
import settings from "./routes/settings.ts";
import users from "./routes/users.ts";
import systemLogs from "./routes/system-logs.ts";
import { writeSystemLog } from "./logging.ts";
import { createRestD1, isRemoteD1Unavailable } from "./db/rest-d1.ts";
import type { Env } from "./env.ts";

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ name: "livraria-api", status: "ok" }));

app.get("/api/health/database", async (c) => {
  try {
    const database = createRestD1(c.env);
    await database.prepare("SELECT 1 AS connection_ok").first();

    // Check the exact columns Better Auth reads and writes. This catches
    // unapplied auth migrations without returning any user or session data.
    const authSchemaChecks = [
      "SELECT id, name, email, email_verified, image, created_at, updated_at, role, banned, ban_reason, ban_expires, username, display_username, cin, phone, degree FROM user LIMIT 0",
      "SELECT id, expires_at, token, created_at, updated_at, ip_address, user_agent, impersonated_by, user_id FROM session LIMIT 0",
      "SELECT id, account_id, provider_id, user_id, access_token, refresh_token, id_token, access_token_expires_at, refresh_token_expires_at, scope, password, created_at, updated_at FROM account LIMIT 0",
      "SELECT id, identifier, value, expires_at, created_at, updated_at FROM verification LIMIT 0",
    ];
    try {
      for (const sql of authSchemaChecks) {
        await database.prepare(sql).all();
      }
    } catch (error) {
      console.error("[DB health] O D1 responde, mas o esquema de autenticação está incompleto.", {
        errorName: error instanceof Error ? error.name : "UnknownError",
        upstreamStatus: typeof error === "object" && error !== null && "status" in error
          ? Number((error as { status: unknown }).status)
          : undefined,
        message: error instanceof Error ? error.message.slice(0, 180) : "Erro desconhecido",
      });
      return c.json({
        name: "livraria-api",
        database: "ok",
        authenticationSchema: "error",
        code: "AUTH_SCHEMA_MISMATCH",
      }, 503);
    }

    return c.json({
      name: "livraria-api",
      database: "ok",
      authenticationSchema: "ok",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const upstreamStatus = typeof error === "object" && error !== null && "status" in error
      ? Number((error as { status: unknown }).status)
      : undefined;
    const code = message === "Configuração do banco remoto incompleta."
      ? "DATABASE_CONFIGURATION_MISSING"
      : error instanceof Error && error.name === "RemoteD1Error"
        ? "CLOUDFLARE_D1_REJECTED_REQUEST"
        : error instanceof TypeError
          ? "NETWORK_ERROR"
          : "DATABASE_QUERY_FAILED";
    console.error("[DB health] Falha no teste de conexão com D1.", {
      code,
      upstreamStatus: Number.isFinite(upstreamStatus) ? upstreamStatus : undefined,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return c.json({
      name: "livraria-api",
      database: "error",
      code,
      ...(Number.isFinite(upstreamStatus) ? { upstreamStatus } : {}),
    }, 503);
  }
});

app.on(["GET", "POST"], "/api/auth/*", async (c) => {
  const response = await createAuth(c.env).handler(c.req.raw);
  if (response.status >= 400) {
    const errorBody = await response.clone().json().catch(() => null) as
      | { code?: unknown; message?: unknown }
      | null;
    console.error("[Auth] Better Auth retornou uma resposta de erro.", {
      method: c.req.method,
      path: c.req.path,
      status: response.status,
      code: typeof errorBody?.code === "string" ? errorBody.code.slice(0, 80) : undefined,
      message: typeof errorBody?.message === "string" ? errorBody.message.slice(0, 160) : undefined,
    });
    await writeSystemLog(c.env, {
      level: response.status >= 500 ? "error" : "warning",
      area: "Autenticação",
      message: `Falha na requisição de autenticação (${response.status}).`,
      statusCode: response.status,
    });
  }
  return response;
});
app.route("/api/books", books);
app.route("/api/loans", loans);
app.route("/api/activity", activity);
app.route("/api/settings", settings);
app.route("/api/users", users);
app.route("/api/system-logs", systemLogs);

app.onError(async (error, c) => {
  const isLoanRoute = c.req.path.startsWith("/api/loans");
  const technicalMessage = `${error.name}: ${error.message}\n${error.stack ?? ""}`;
  const missingLoanSchema = isLoanRoute && /no such (?:table|column)|does not exist/i.test(error.message);
  const remoteDatabaseUnavailable = isRemoteD1Unavailable(error);
  const area = isLoanRoute ? loanErrorArea(c.req.path) : "Backend";
  const status = missingLoanSchema || remoteDatabaseUnavailable ? 503 : 500;

  console.error("[API] Exceção não tratada.", {
    method: c.req.method,
    path: c.req.path,
    errorName: error.name,
    errorMessage: error.message.slice(0, 200),
    remoteDatabaseUnavailable,
    status,
  });

  await writeSystemLog(c.env, {
    level: "error",
    area,
    message: missingLoanSchema
      ? "As tabelas necessárias para empréstimos não estão disponíveis."
      : remoteDatabaseUnavailable
        ? "Não foi possível conectar ao banco de dados remoto."
        : "O servidor não conseguiu concluir uma operação.",
    technicalDetail: `${c.req.method} ${c.req.path}\n${technicalMessage}`,
    statusCode: status,
  });

  if (missingLoanSchema) {
    return c.json({
      error: "Os empréstimos ainda não estão habilitados no banco. É necessário aplicar as atualizações do banco de dados antes de continuar.",
    }, 503);
  }
  if (remoteDatabaseUnavailable) {
    return c.json({
      error: isLoanRoute
        ? "Não foi possível confirmar a operação porque o banco remoto está indisponível. Atualize a lista antes de tentar novamente."
        : "Não foi possível conectar ao banco remoto. Tente novamente quando o serviço estiver disponível.",
    }, status);
  }
  if (isLoanRoute) {
    return c.json({ error: loanFailureMessage(c.req.method, c.req.path) }, status);
  }
  return c.json({ error: "Ocorreu uma falha interna ao processar esta solicitação. Tente novamente." }, status);
});

function loanErrorArea(path: string) {
  if (path.endsWith("/return-confirmation")) return "Confirmação de devolução";
  if (path.endsWith("/return-request")) return "Solicitação de devolução";
  if (path.includes("/decision")) return "Decisão de solicitação";
  if (path.endsWith("/requests")) return "Solicitação de empréstimo";
  return "Consulta de empréstimos";
}

function loanFailureMessage(method: string, path: string) {
  if (path.endsWith("/return-confirmation")) return "Não foi possível confirmar a devolução. Atualize os empréstimos e tente novamente.";
  if (path.endsWith("/return-request")) return "Não foi possível registrar o pedido de devolução. Tente novamente.";
  if (path.includes("/decision")) return "Não foi possível concluir a decisão da solicitação. Atualize a lista e tente novamente.";
  if (method === "POST" && path.endsWith("/requests")) return "Não foi possível registrar a solicitação de empréstimo. Tente novamente.";
  return "Não foi possível carregar as solicitações e os empréstimos. Tente atualizar a lista.";
}

export default app;
