import { describe, expect, test } from "bun:test";
import { EloverblikClient, EloverblikError } from "./eloverblik.ts";

type FetchCall = { url: string; init?: RequestInit };

function makeFetchStub(responder: (call: FetchCall) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push({ url, init });
    return responder({ url, init });
  };
  return { fetchFn, calls };
}

const TOKEN_URL = "https://api.eloverblik.dk/CustomerApi/api/Token";

describe("EloverblikClient.getAccessToken", () => {
  test("exchanges refresh token for access token", async () => {
    const { fetchFn, calls } = makeFetchStub(() =>
      Response.json({ result: "access-jwt" })
    );

    const client = new EloverblikClient({
      refreshToken: "refresh-jwt",
      fetch: fetchFn,
    });
    const token = await client.getAccessToken();

    expect(token).toBe("access-jwt");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(TOKEN_URL);
    expect((calls[0]!.init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer refresh-jwt"
    );
  });

  test("caches the access token across calls", async () => {
    const { fetchFn, calls } = makeFetchStub(() =>
      Response.json({ result: "access-jwt" })
    );
    const client = new EloverblikClient({ refreshToken: "rt", fetch: fetchFn });

    await client.getAccessToken();
    await client.getAccessToken();
    await client.getAccessToken();

    expect(calls).toHaveLength(1);
  });

  test("refreshes the token after expiry", async () => {
    let callCount = 0;
    const { fetchFn } = makeFetchStub(() => {
      callCount++;
      return Response.json({ result: `access-jwt-${callCount}` });
    });
    let now = 1_000_000;
    const client = new EloverblikClient({
      refreshToken: "rt",
      fetch: fetchFn,
      now: () => now,
    });

    const t1 = await client.getAccessToken();
    expect(t1).toBe("access-jwt-1");

    // Advance past the 24h expiry window.
    now += 24 * 60 * 60 * 1000 + 1;
    const t2 = await client.getAccessToken();
    expect(t2).toBe("access-jwt-2");
  });

  test("single-flight: concurrent calls share one fetch", async () => {
    let callCount = 0;
    let resolveResponse: ((res: Response) => void) | undefined;
    const fetchFn = async () => {
      callCount++;
      return new Promise<Response>((resolve) => {
        resolveResponse = resolve;
      });
    };
    const client = new EloverblikClient({ refreshToken: "rt", fetch: fetchFn });

    const p1 = client.getAccessToken();
    const p2 = client.getAccessToken();
    const p3 = client.getAccessToken();

    expect(callCount).toBe(1);
    resolveResponse!(Response.json({ result: "access-jwt" }));
    const [a, b, c] = await Promise.all([p1, p2, p3]);
    expect([a, b, c]).toEqual(["access-jwt", "access-jwt", "access-jwt"]);
    expect(callCount).toBe(1);
  });

  test("throws a clear error on 401 from token endpoint", async () => {
    const { fetchFn } = makeFetchStub(
      () => new Response("Unauthorized", { status: 401 })
    );
    const client = new EloverblikClient({ refreshToken: "bad", fetch: fetchFn });

    await expect(client.getAccessToken()).rejects.toBeInstanceOf(EloverblikError);
    await expect(client.getAccessToken()).rejects.toMatchObject({
      status: 401,
      code: "INVALID_REFRESH_TOKEN",
    });
  });
});

describe("EloverblikClient.request", () => {
  function tokenThen(handler: (call: FetchCall) => Response | Promise<Response>) {
    let tokenServed = false;
    return (call: FetchCall) => {
      if (!tokenServed && call.url.endsWith("/api/Token")) {
        tokenServed = true;
        return Response.json({ result: "access-jwt" });
      }
      return handler(call);
    };
  }

  test("attaches Bearer access token and JSON headers", async () => {
    const { fetchFn, calls } = makeFetchStub(
      tokenThen(() => Response.json({ ok: true }))
    );
    const client = new EloverblikClient({ refreshToken: "rt", fetch: fetchFn });

    const result = await client.request<{ ok: boolean }>("GET", "/api/1/ping");

    expect(result).toEqual({ ok: true });
    const dataCall = calls[1]!;
    const headers = dataCall.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer access-jwt");
    expect(headers.Accept).toBe("application/json");
    expect(dataCall.url).toBe("https://api.eloverblik.dk/CustomerApi/api/1/ping");
    expect(dataCall.init?.method).toBe("GET");
  });

  test("serializes JSON body and sets Content-Type for POST", async () => {
    const { fetchFn, calls } = makeFetchStub(
      tokenThen(() => Response.json({ accepted: true }))
    );
    const client = new EloverblikClient({ refreshToken: "rt", fetch: fetchFn });

    await client.request("POST", "/api/1/echo", { hello: "world" });

    const dataCall = calls[1]!;
    expect(dataCall.init?.method).toBe("POST");
    expect(dataCall.init?.body).toBe(JSON.stringify({ hello: "world" }));
    expect((dataCall.init?.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json"
    );
  });

  test("retries on 503 with backoff and eventually succeeds", async () => {
    let dataCalls = 0;
    const { fetchFn } = makeFetchStub(
      tokenThen(() => {
        dataCalls++;
        if (dataCalls < 3) {
          return new Response("upstream down", { status: 503 });
        }
        return Response.json({ ok: true });
      })
    );
    const sleeps: number[] = [];
    const client = new EloverblikClient({
      refreshToken: "rt",
      fetch: fetchFn,
      retryDelaysMs: [1, 2, 4],
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    const result = await client.request<{ ok: boolean }>("GET", "/api/1/x");
    expect(result).toEqual({ ok: true });
    expect(dataCalls).toBe(3);
    expect(sleeps).toEqual([1, 2]);
  });

  test("retries on 429 then maps to RATE_LIMITED after exhaustion", async () => {
    const { fetchFn } = makeFetchStub(
      tokenThen(() => new Response("slow down", { status: 429 }))
    );
    const client = new EloverblikClient({
      refreshToken: "rt",
      fetch: fetchFn,
      retryDelaysMs: [0, 0, 0],
      sleep: async () => {},
    });

    await expect(client.request("GET", "/api/1/x")).rejects.toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
    });
  });

  test("maps 401 on data endpoint to INVALID_REFRESH_TOKEN", async () => {
    const { fetchFn } = makeFetchStub(
      tokenThen(() => new Response("nope", { status: 401 }))
    );
    const client = new EloverblikClient({
      refreshToken: "rt",
      fetch: fetchFn,
      retryDelaysMs: [],
      sleep: async () => {},
    });

    await expect(client.request("GET", "/api/1/x")).rejects.toMatchObject({
      code: "INVALID_REFRESH_TOKEN",
      status: 401,
    });
  });

  test("does not retry on 500 — surfaces UPSTREAM_UNAVAILABLE", async () => {
    let dataCalls = 0;
    const { fetchFn } = makeFetchStub(
      tokenThen(() => {
        dataCalls++;
        return new Response("boom", { status: 500 });
      })
    );
    const client = new EloverblikClient({
      refreshToken: "rt",
      fetch: fetchFn,
      retryDelaysMs: [],
      sleep: async () => {},
    });

    await expect(client.request("GET", "/api/1/x")).rejects.toMatchObject({
      code: "UPSTREAM_UNAVAILABLE",
      status: 500,
    });
    expect(dataCalls).toBe(1);
  });
});
