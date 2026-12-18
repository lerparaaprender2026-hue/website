export interface Env {
  DATABASE_ID: string;
  API_TOKEN: string;
  ACCOUNT_ID?: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_TRUSTED_ORIGINS?: string;
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  GOOGLE_BOOKS_API_KEY?: string;
}
