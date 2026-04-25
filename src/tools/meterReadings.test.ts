import { describe, expect, test } from "bun:test";
import { EloverblikClient } from "../client/eloverblik.ts";
import { getMeterReadings } from "./meterReadings.ts";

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

describe("get_meter_readings tool", () => {
  test("posts to getmeterreadings with date range and returns result", async () => {
    const fakeReadings = [
      {
        meteringPointId: "571313100000000001",
        readings: [{ readingDate: "2025-04-01", meterReading: 12345.6 }],
      },
    ];
    const { client, calls } = clientWith(() =>
      Response.json({ result: fakeReadings })
    );

    const result = await getMeterReadings.handler(client, {
      meteringPointIds: ["571313100000000001"],
      from: "2025-03-01",
      to: "2025-04-01",
    });

    expect(result).toEqual(fakeReadings);
    const dataCall = calls[1]!;
    expect(dataCall.url).toBe(
      "https://api.eloverblik.dk/CustomerApi/api/1/meterdata/getmeterreadings/2025-03-01/2025-04-01"
    );
    expect(dataCall.init?.method).toBe("POST");
    expect(dataCall.init?.body).toBe(
      JSON.stringify({
        meteringPoints: { meteringPoint: ["571313100000000001"] },
      })
    );
  });

  test("rejects non-ISO dates", () => {
    const parsed = getMeterReadings.inputSchema.safeParse({
      meteringPointIds: ["571313100000000001"],
      from: "yesterday",
      to: "today",
    });
    expect(parsed.success).toBe(false);
  });
});
