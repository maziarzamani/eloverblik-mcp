import { describe, expect, test } from "bun:test";
import { EloverblikClient } from "../client/eloverblik.ts";
import { listMeteringPoints, getMeteringPointDetails } from "./meteringPoints.ts";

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

describe("list_metering_points tool", () => {
  test("calls /meteringpoints with includeAll=false by default and returns result array", async () => {
    const fakePoints = [
      { meteringPointId: "571313100000000001", typeOfMP: "E17" },
    ];
    const { client, calls } = clientWith(() =>
      Response.json({ result: fakePoints })
    );

    const result = await listMeteringPoints.handler(client, {});

    expect(result).toEqual(fakePoints);
    const dataCall = calls[1]!;
    expect(dataCall.url).toBe(
      "https://api.eloverblik.dk/CustomerApi/api/1/meteringpoints/meteringpoints?includeAll=false"
    );
    expect(dataCall.init?.method).toBe("GET");
  });

  test("passes includeAll=true when requested", async () => {
    const { client, calls } = clientWith(() => Response.json({ result: [] }));
    await listMeteringPoints.handler(client, { includeAll: true });
    expect(calls[1]!.url).toBe(
      "https://api.eloverblik.dk/CustomerApi/api/1/meteringpoints/meteringpoints?includeAll=true"
    );
  });
});

describe("get_metering_point_details tool", () => {
  test("posts metering point ids and returns the result array", async () => {
    const fakeDetails = [
      {
        meteringPointId: "571313100000000001",
        result: { streetName: "Vejnavn", buildingNumber: "1" },
      },
    ];
    const { client, calls } = clientWith(() =>
      Response.json({ result: fakeDetails })
    );

    const result = await getMeteringPointDetails.handler(client, {
      meteringPointIds: ["571313100000000001"],
    });

    expect(result).toEqual(fakeDetails);
    const dataCall = calls[1]!;
    expect(dataCall.url).toBe(
      "https://api.eloverblik.dk/CustomerApi/api/1/meteringpoints/meteringpoint/getdetails"
    );
    expect(dataCall.init?.method).toBe("POST");
    expect(dataCall.init?.body).toBe(
      JSON.stringify({
        meteringPoints: { meteringPoint: ["571313100000000001"] },
      })
    );
  });

  test("rejects empty meteringPointIds via schema", () => {
    const parsed = getMeteringPointDetails.inputSchema.safeParse({
      meteringPointIds: [],
    });
    expect(parsed.success).toBe(false);
  });
});
