import type { D1Database } from "@cloudflare/workers-types";
import type { Env } from "../env.ts";

interface RestQueryMeta {
  changes?: number;
  last_row_id?: number;
  [key: string]: unknown;
}

interface RestQueryResult {
  results?: unknown[];
  success?: boolean;
  meta?: RestQueryMeta;
}

interface RestApiResponse {
  result?: RestQueryResult[];
  success?: boolean;
  errors?: Array<{ message?: string }>;
}

class RemoteD1Error extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "RemoteD1Error";
  }
}

export function isRemoteD1Unavailable(error: unknown): boolean {
  if (error instanceof RemoteD1Error) {
    return error.status === 401 || error.status === 403 || error.status >= 500;
  }
  return error instanceof TypeError ||
    (error instanceof Error && error.message === "Configuração do banco remoto incompleta.");
}

export function createRestD1(env: Env): D1Database {
  const accountId = env.ACCOUNT_ID;
  if (!accountId || !env.DATABASE_ID || !env.API_TOKEN) {
    throw new Error("Configuração do banco remoto incompleta.");
  }
  const accountPath = encodeURIComponent(accountId);
  const databasePath = encodeURIComponent(env.DATABASE_ID);

  async function execute(sql: string, params: unknown[] = []): Promise<RestQueryResult> {
    let response: Response;
    try {
      response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountPath}/d1/database/${databasePath}/query`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.API_TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ sql, params }),
        },
      );
    } catch (error) {
      console.error("[D1 REST] Falha de rede ao chamar a Cloudflare.", {
        message: error instanceof Error ? error.message : "Erro de rede desconhecido.",
      });
      throw error;
    }

    let body: RestApiResponse;
    try {
      body = await response.json() as RestApiResponse;
    } catch (error) {
      console.error("[D1 REST] A Cloudflare retornou uma resposta que não pôde ser lida.", {
        status: response.status,
        message: error instanceof Error ? error.message : "Resposta inválida.",
      });
      throw error;
    }

    if (!response.ok || !body.success) {
      const message = body.errors?.[0]?.message ?? "Falha ao consultar o D1 remoto.";
      console.error("[D1 REST] A API da Cloudflare recusou a consulta ao D1.", {
        status: response.status,
        message,
      });
      throw new RemoteD1Error(message, response.status);
    }

    return body.result?.[0] ?? { results: [], success: true, meta: {} };
  }

  function prepare(sql: string) {
    let parameters: unknown[] = [];

    const statement = {
      bind(...values: unknown[]) {
        parameters = values;
        return statement;
      },
      async all<T = unknown>() {
        const result = await execute(sql, parameters);
        return {
          results: (result.results ?? []) as T[],
          success: result.success !== false,
          meta: result.meta ?? {},
        };
      },
      async first<T = unknown>(column?: string) {
        const result = await execute(sql, parameters);
        const row = result.results?.[0] as Record<string, unknown> | undefined;
        if (!row) return null;
        if (column) return (row[column] as T) ?? null;
        return row as T;
      },
      async run() {
        const result = await execute(sql, parameters);
        return {
          success: result.success !== false,
          meta: result.meta ?? {},
          results: result.results ?? [],
        };
      },
      async raw<T = unknown[]>() {
        const result = await execute(sql, parameters);
        return (result.results ?? []).map((row) =>
          Object.values(row as Record<string, unknown>),
        ) as T[];
      },
    };

    return statement;
  }

  return {
    prepare,
    async exec(sql: string) {
      const result = await execute(sql);
      return { count: 1, duration: 0 };
    },
    async batch(statements: unknown[]) {
      const results = [];
      for (const statement of statements as Array<{ run: () => Promise<unknown> }>) {
        results.push(await statement.run());
      }
      return results;
    },
  } as unknown as D1Database;
}
