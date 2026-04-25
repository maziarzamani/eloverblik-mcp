import { describe, expect, test } from "bun:test";
import { EloverblikClient } from "../client/eloverblik.ts";
import { getCharges } from "./charges.ts";

type FetchCall = { url: string; init?: RequestInit };

function clientWith(responder: (call: FetchCall) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  let tokenServed = false;
  const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push({ url, init });
    if (!tokenServed && url.endsWith("/api/Token")) {
      tokenServed = true;
      return Response.json({ result: "access-jwt" });
    }
    return responder({ url, init });
  };
  const client = new EloverblikClient({ refreshToken: "rt", fetch: fetchFn });
  return { client, calls };
}

describe("get_charges tool", () => {
  test("posts to getcharges and returns result array", async () => {
    const fakeCharges = [
      {
        meteringPointId: "571313100000000001",
        result: {
          subscriptions: [{ name: "Abonnement", price: 35 }],
          fees: [],
          tariffs: [{ name: "Nettarif C", price: 0.85 }],
        },
      },
    ];
    const { client, calls } = clientWith(() =>
      Response.json({ result: fakeCharges })
    );

    const result = await getCharges.handler(client, {
      meteringPointIds: ["571313100000000001"],
    });

    expect(result).toEqual(fakeCharges);
    const dataCall = calls[1]!;
    expect(dataCall.url).toBe(
      "https://api.eloverblik.dk/CustomerApi/api/1/meteringpoints/meteringpoint/getcharges"
    );
    expect(dataCall.init?.method).toBe("POST");
    expect(dataCall.init?.body).toBe(
      JSON.stringify({
        meteringPoints: { meteringPoint: ["571313100000000001"] },
      })
    );
  });
});
