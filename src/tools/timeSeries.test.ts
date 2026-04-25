import { describe, expect, test } from "bun:test";
import { EloverblikClient } from "../client/eloverblik.ts";
import { getTimeSeries } from "./timeSeries.ts";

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

const HOURLY_CIM_RESPONSE = {
  result: [
    {
      success: true,
      MyEnergyData_MarketDocument: {
        TimeSeries: [
          {
            mRID: "1",
            marketEvaluationPoint: {
              mRID: { name: "571313100000000001" },
            },
            "measurement_Unit.name": "KWH",
            Period: [
              {
                resolution: "PT1H",
                timeInterval: {
                  start: "2025-04-01T22:00:00Z",
                  end: "2025-04-02T22:00:00Z",
                },
                Point: [
                  {
                    position: "1",
                    "out_Quantity.quantity": "0.342",
                    "out_Quantity.quality": "A04",
                  },
                  {
                    position: "2",
                    "out_Quantity.quantity": "0.501",
                    "out_Quantity.quality": "A04",
                  },
                  {
                    position: "3",
                    "out_Quantity.quantity": "0.288",
                    "out_Quantity.quality": "A04",
                  },
                ],
              },
            ],
          },
        ],
      },
    },
  ],
};

describe("get_time_series tool", () => {
  test("posts to gettimeseries with date range and aggregation in path", async () => {
    const { client, calls } = clientWith(() =>
      Response.json(HOURLY_CIM_RESPONSE)
    );

    await getTimeSeries.handler(client, {
      meteringPointIds: ["571313100000000001"],
      from: "2025-04-02",
      to: "2025-04-03",
      aggregation: "Hour",
    });

    const dataCall = calls[1]!;
    expect(dataCall.url).toBe(
      "https://api.eloverblik.dk/CustomerApi/api/1/meterdata/gettimeseries/2025-04-02/2025-04-03/Hour"
    );
    expect(dataCall.init?.method).toBe("POST");
    expect(dataCall.init?.body).toBe(
      JSON.stringify({
        meteringPoints: { meteringPoint: ["571313100000000001"] },
      })
    );
  });

  test("flattens the CIM envelope by default (PT1H resolution)", async () => {
    const { client } = clientWith(() => Response.json(HOURLY_CIM_RESPONSE));

    const result = await getTimeSeries.handler(client, {
      meteringPointIds: ["571313100000000001"],
      from: "2025-04-02",
      to: "2025-04-03",
      aggregation: "Hour",
    });

    expect(result).toEqual([
      {
        meteringPointId: "571313100000000001",
        unit: "KWH",
        resolution: "PT1H",
        periodStart: "2025-04-01T22:00:00Z",
        periodEnd: "2025-04-02T22:00:00Z",
        points: [
          {
            start: "2025-04-01T22:00:00.000Z",
            end: "2025-04-01T23:00:00.000Z",
            quantity: 0.342,
            quality: "A04",
          },
          {
            start: "2025-04-01T23:00:00.000Z",
            end: "2025-04-02T00:00:00.000Z",
            quantity: 0.501,
            quality: "A04",
          },
          {
            start: "2025-04-02T00:00:00.000Z",
            end: "2025-04-02T01:00:00.000Z",
            quantity: 0.288,
            quality: "A04",
          },
        ],
      },
    ]);
  });

  test("returns raw payload when raw=true", async () => {
    const { client } = clientWith(() => Response.json(HOURLY_CIM_RESPONSE));
    const result = await getTimeSeries.handler(client, {
      meteringPointIds: ["571313100000000001"],
      from: "2025-04-02",
      to: "2025-04-03",
      aggregation: "Hour",
      raw: true,
    });
    expect(result).toEqual(HOURLY_CIM_RESPONSE.result);
  });

  test("surfaces per-item failures", async () => {
    const failedResponse = {
      result: [
        {
          success: false,
          errorCode: "E1234",
          errorText: "No data",
          marketEvaluationPoint: { mRID: "571313100000000001" },
        },
      ],
    };
    const { client } = clientWith(() => Response.json(failedResponse));
    const result = await getTimeSeries.handler(client, {
      meteringPointIds: ["571313100000000001"],
      from: "2025-04-02",
      to: "2025-04-03",
      aggregation: "Hour",
    });
    expect(result).toEqual([
      {
        meteringPointId: "571313100000000001",
        success: false,
        errorCode: "E1234",
        errorText: "No data",
      },
    ]);
  });

  test("rejects non-ISO dates via schema", () => {
    const parsed = getTimeSeries.inputSchema.safeParse({
      meteringPointIds: ["571313100000000001"],
      from: "yesterday",
      to: "today",
      aggregation: "Hour",
    });
    expect(parsed.success).toBe(false);
  });

  test("rejects unknown aggregation values", () => {
    const parsed = getTimeSeries.inputSchema.safeParse({
      meteringPointIds: ["571313100000000001"],
      from: "2025-04-02",
      to: "2025-04-03",
      aggregation: "Minute",
    });
    expect(parsed.success).toBe(false);
  });

  test("flattens multi-period responses (one Period per day) into a single points array", async () => {
    // Eloverblik splits multi-day hourly responses into one Period per day.
    // The flattener must concatenate points across all Periods.
    const multiDay = {
      result: [
        {
          success: true,
          MyEnergyData_MarketDocument: {
            TimeSeries: [
              {
                marketEvaluationPoint: {
                  mRID: { name: "571313100000000001" },
                },
                "measurement_Unit.name": "KWH",
                Period: [
                  {
                    resolution: "PT1H",
                    timeInterval: {
                      start: "2026-04-17T22:00:00Z",
                      end: "2026-04-18T22:00:00Z",
                    },
                    Point: Array.from({ length: 24 }, (_, i) => ({
                      position: String(i + 1),
                      "out_Quantity.quantity": (0.1 + i * 0.01).toFixed(3),
                      "out_Quantity.quality": "A04",
                    })),
                  },
                  {
                    resolution: "PT1H",
                    timeInterval: {
                      start: "2026-04-18T22:00:00Z",
                      end: "2026-04-19T22:00:00Z",
                    },
                    Point: Array.from({ length: 24 }, (_, i) => ({
                      position: String(i + 1),
                      "out_Quantity.quantity": (0.5 + i * 0.01).toFixed(3),
                      "out_Quantity.quality": "A04",
                    })),
                  },
                  {
                    resolution: "PT1H",
                    timeInterval: {
                      start: "2026-04-19T22:00:00Z",
                      end: "2026-04-20T22:00:00Z",
                    },
                    Point: Array.from({ length: 24 }, (_, i) => ({
                      position: String(i + 1),
                      "out_Quantity.quantity": (0.9 + i * 0.01).toFixed(3),
                      "out_Quantity.quality": "A04",
                    })),
                  },
                ],
              },
            ],
          },
        },
      ],
    };
    const { client } = clientWith(() => Response.json(multiDay));
    type Flat = {
      meteringPointId: string;
      unit: string;
      resolution: string;
      periodStart: string;
      periodEnd: string;
      points: Array<{ start: string; end: string; quantity: number; quality: string }>;
    };
    const result = (await getTimeSeries.handler(client, {
      meteringPointIds: ["571313100000000001"],
      from: "2026-04-18",
      to: "2026-04-21",
      aggregation: "Hour",
    })) as Flat[];

    expect(result[0]!.points).toHaveLength(72);
    expect(result[0]!.periodStart).toBe("2026-04-17T22:00:00Z");
    expect(result[0]!.periodEnd).toBe("2026-04-20T22:00:00Z");
    expect(result[0]!.points[0]!.start).toBe("2026-04-17T22:00:00.000Z");
    expect(result[0]!.points[0]!.end).toBe("2026-04-17T23:00:00.000Z");
    expect(result[0]!.points[23]!.start).toBe("2026-04-18T21:00:00.000Z");
    expect(result[0]!.points[24]!.start).toBe("2026-04-18T22:00:00.000Z");
    expect(result[0]!.points[71]!.start).toBe("2026-04-20T21:00:00.000Z");
    expect(result[0]!.points[71]!.end).toBe("2026-04-20T22:00:00.000Z");
  });

  test("flattens daily resolution (P1D)", async () => {
    const { client } = clientWith(() =>
      Response.json({
        result: [
          {
            success: true,
            MyEnergyData_MarketDocument: {
              TimeSeries: [
                {
                  marketEvaluationPoint: {
                    mRID: { name: "571313100000000001" },
                  },
                  "measurement_Unit.name": "KWH",
                  Period: [
                    {
                      resolution: "P1D",
                      timeInterval: {
                        start: "2025-04-01T22:00:00Z",
                        end: "2025-04-04T22:00:00Z",
                      },
                      Point: [
                        {
                          position: "1",
                          "out_Quantity.quantity": "10.5",
                          "out_Quantity.quality": "A04",
                        },
                        {
                          position: "2",
                          "out_Quantity.quantity": "11.2",
                          "out_Quantity.quality": "A04",
                        },
                        {
                          position: "3",
                          "out_Quantity.quantity": "9.8",
                          "out_Quantity.quality": "A04",
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        ],
      })
    );
    type FlatPoint = {
      start: string;
      end: string;
      quantity: number;
      quality: string;
    };
    const result = (await getTimeSeries.handler(client, {
      meteringPointIds: ["571313100000000001"],
      from: "2025-04-02",
      to: "2025-04-05",
      aggregation: "Day",
    })) as Array<{ points: FlatPoint[] }>;

    expect(result[0]!.points).toEqual([
      {
        start: "2025-04-01T22:00:00.000Z",
        end: "2025-04-02T22:00:00.000Z",
        quantity: 10.5,
        quality: "A04",
      },
      {
        start: "2025-04-02T22:00:00.000Z",
        end: "2025-04-03T22:00:00.000Z",
        quantity: 11.2,
        quality: "A04",
      },
      {
        start: "2025-04-03T22:00:00.000Z",
        end: "2025-04-04T22:00:00.000Z",
        quantity: 9.8,
        quality: "A04",
      },
    ]);
  });
});
