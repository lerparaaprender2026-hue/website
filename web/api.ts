export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role?: string;
  username?: string | null;
  phone?: string | null;
  degree?: number;
  banned?: boolean | null;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  isbn: string | null;
  stock: number;
  format: "physical" | "online";
  access_url: string | null;
  publisher: string | null;
  published_at: string | null;
  description: string | null;
  minimum_degree: number;
  image_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface Member extends AuthUser {
  createdAt: string;
}

export interface BookInput {
  title: string;
  author: string;
  isbn?: string | null;
  stock?: number;
  format: "physical" | "online";
  access_url?: string | null;
  publisher: string;
  published_at: string;
  description?: string | null;
  minimum_degree: number;
  image_url?: string | null;
}

export interface LoanRequest {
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
}

export interface LoanRecord {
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
}

export interface LoanOverview {
  requests: LoanRequest[];
  loans: LoanRecord[];
  availability: Array<{ book_id: string; state: "available" | "pending" | "borrowed" }>;
}

export interface UserLoanHistory {
  user: { id: string; name: string };
  loans: LoanRecord[];
}

export interface BookLoanHistory {
  loans: LoanRecord[];
}

export interface LibrarySettings {
  libraryName: string;
  defaultCoverUrl: string;
  loanDurationDays: number;
  dailyFineAmount: number;
}

export interface ActivityLog {
  id: string;
  actor_id: string;
  actor_name: string;
  action: string;
  target: string;
  detail: string | null;
  created_at: string;
}

export interface SystemLog {
  id: string;
  occurred_at: string;
  level: "info" | "warning" | "error";
  area: string;
  message: string;
  category?: string;
  origin?: string;
  description?: string;
  technical_detail: string | null;
  status_code: number | null;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new Error("Não foi possível conectar à biblioteca. Verifique a conexão e tente novamente.");
  }

  const body: { message?: string; error?: string } | null = await response.json().catch(() => null);
  if (!response.ok) {
    const rawMessage = body?.message ?? body?.error;
    let message = rawMessage ?? "Não foi possível concluir a solicitação.";

    if (response.status === 502 || response.status === 503) {
      message = "O serviço da biblioteca está temporariamente indisponível. Tente novamente em alguns instantes.";
    } else if (/username.*already.*taken|already.*taken.*username/i.test(message)) {
      message = "Este CIN já está cadastrado. Use outro CIN ou recupere o acesso.";
    } else if (/email.*already|already.*email|user.*already.*exists/i.test(message)) {
      message = "Este e-mail já está cadastrado. Use outro e-mail ou faça login.";
    }

    throw new Error(message);
  }
  return body as T;
}

export function post(path: string, body?: unknown): RequestInit {
  return {
    method: "POST",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}