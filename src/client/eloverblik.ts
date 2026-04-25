export type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type EloverblikErrorCode =
  | "INVALID_REFRESH_TOKEN"
  | "UPSTREAM_UNAVAILABLE"
  | "RATE_LIMITED"
  | "BAD_RESPONSE"
  | "HTTP_ERROR";

export class EloverblikError extends Error {
  readonly status: number;
  readonly code: EloverblikErrorCode;
  readonly body?: string;

  constructor(opts: { message: string; status: number; code: EloverblikErrorCode; body?: string }) {
    super(opts.message);
    this.name = "EloverblikError";
    this.status = opts.status;
    this.code = opts.code;
    this.body = opts.body;
  }
}

const BASE_URL = "https://api.eloverblik.dk/CustomerApi";
const TOKEN_PATH = "/api/Token";
const ACCESS_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const REFRESH_BEFORE_EXPIRY_MS = 5 * 60 * 1000;

const RETRY_STATUSES = new Set([429, 503]);
const DEFAULT_RETRY_DELAYS_MS = [2000, 4000, 8000];

export interface EloverblikClientOptions {
  refreshToken: string;
  fetch?: FetchFn;
  now?: () => number;
  baseUrl?: string;
  userAgent?: string;
  retryDelaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
}

interface CachedToken {
  token: string;
  expiresAt: number;
}

export class EloverblikClient {
  private readonly refreshToken: string;
  private readonly fetchFn: FetchFn;
  private readonly now: () => number;
  private readonly baseUrl: string;
  private readonly userAgent: string;
  private readonly retryDelaysMs: number[];
  private readonly sleep: (ms: number) => Promise<void>;

  private cached?: CachedToken;
  private inFlight?: Promise<string>;

  constructor(opts: EloverblikClientOptions) {
    if (!opts.refreshToken) {
      throw new Error("EloverblikClient: refreshToken is required");
    }
    this.refreshToken = opts.refreshToken;
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
    this.now = opts.now ?? (() => Date.now());
    this.baseUrl = opts.baseUrl ?? BASE_URL;
    this.userAgent = opts.userAgent ?? "eloverblik-mcp";
    this.retryDelaysMs = opts.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const attempts = this.retryDelaysMs.length + 1;
    let lastResponse: Response | undefined;

    for (let attempt = 0; attempt < attempts; attempt++) {
      const accessToken = await this.getAccessToken();
      const headers: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "User-Agent": this.userAgent,
      };
      const init: RequestInit = { method, headers };
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(body);
      }

      const res = await this.fetchFn(url, init);
      lastResponse = res;

      if (res.ok) {
        return (await res.json()) as T;
      }

      if (RETRY_STATUSES.has(res.status) && attempt < attempts - 1) {
        await this.sleep(this.retryDelaysMs[attempt]!);
        continue;
      }

      throw await mapErrorResponse(res);
    }

    // Unreachable in practice — the loop either returns or throws.
    throw await mapErrorResponse(lastResponse!);
  }

  async getAccessToken(): Promise<string> {
    if (this.cached && this.cached.expiresAt - REFRESH_BEFORE_EXPIRY_MS > this.now()) {
      return this.cached.token;
    }
    if (this.inFlight) return this.inFlight;

    this.inFlight = (async () => {
      try {
        const res = await this.fetchFn(`${this.baseUrl}${TOKEN_PATH}`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${this.refreshToken}`,
            Accept: "application/json",
            "User-Agent": this.userAgent,
          },
        });

        if (res.status === 401) {
          throw new EloverblikError({
            message:
              "ElOverblik refresh token is invalid or expired. Generate a new one at eloverblik.dk → Profil → Datadeling.",
            status: 401,
            code: "INVALID_REFRESH_TOKEN",
          });
        }
        if (!res.ok) {
          throw new EloverblikError({
            message: `Token endpoint returned HTTP ${res.status}`,
            status: res.status,
            code: "HTTP_ERROR",
            body: await safeText(res),
          });
        }

        const json = (await res.json()) as { result?: unknown };
        if (typeof json.result !== "string" || json.result.length === 0) {
          throw new EloverblikError({
            message: "Token endpoint returned an unexpected response shape",
            status: res.status,
            code: "BAD_RESPONSE",
          });
        }

        this.cached = {
          token: json.result,
          expiresAt: this.now() + ACCESS_TOKEN_TTL_MS,
        };
        return json.result;
      } finally {
        this.inFlight = undefined;
      }
    })();

    return this.inFlight;
  }
}

async function mapErrorResponse(res: Response): Promise<EloverblikError> {
  const body = await safeText(res);
  if (res.status === 401) {
    return new EloverblikError({
      message:
        "ElOverblik refresh token is invalid or expired. Generate a new one at eloverblik.dk → Profil → Datadeling.",
      status: 401,
      code: "INVALID_REFRESH_TOKEN",
      body,
    });
  }
  if (res.status === 429) {
    return new EloverblikError({
      message: "ElOverblik rate limit exceeded after retries. Try again later.",
      status: 429,
      code: "RATE_LIMITED",
      body,
    });
  }
  if (res.status >= 500) {
    return new EloverblikError({
      message: `ElOverblik upstream is unavailable (HTTP ${res.status}).`,
      status: res.status,
      code: "UPSTREAM_UNAVAILABLE",
      body,
    });
  }
  return new EloverblikError({
    message: `ElOverblik returned HTTP ${res.status}`,
    status: res.status,
    code: "HTTP_ERROR",
    body,
  });
}

async function safeText(res: Response): Promise<string | undefined> {
  try {
    return await res.text();
  } catch {
    return undefined;
  }
}
