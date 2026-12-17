export interface Bindings {
  DB: D1Database;
  LLM_GATEWAY: Fetcher;
  ASSETS: Fetcher;
  PARENT_PIN: string;
  SESSION_SECRET: string;
  GATEWAY_SECRET?: string;
}

export interface Variables {
  isParent?: boolean;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: Variables;
};
