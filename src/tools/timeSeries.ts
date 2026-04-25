import { z } from "zod";
import type { EloverblikClient } from "../client/eloverblik.ts";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be ISO-8601 YYYY-MM-DD");

const aggregationSchema = z.enum(["Actual", "Quarter", "Hour", "Day", "Month", "Year"]);

export const getTimeSeries = {
  name: "get_time_series",
  description:
    "Get electricity consumption time series for one or more metering points. " +
    "Dates are ISO-8601 (YYYY-MM-DD); the `to` date is EXCLUSIVE — to get a single day pass to=from+1. " +
    "By default the verbose CIM response is flattened into {meteringPointId, unit, resolution, points:[{start,end,quantity,quality}]}; " +
    "pass raw=true to receive the untransformed payload.",
  inputSchema: z.object({
    meteringPointIds: z
      .array(z.string().min(1))
      .min(1)
      .describe("Array of metering point ids (18-digit GSRN)."),
    from: isoDate.describe("Start date, inclusive (YYYY-MM-DD)."),
    to: isoDate.describe("End date, EXCLUSIVE (YYYY-MM-DD)."),
    aggregation: aggregationSchema.describe(
      "Granularity of returned points: Actual (raw 15-min), Quarter, Hour, Day, Month, or Year."
    ),
    raw: z
      .boolean()
      .optional()
      .describe("Return the raw CIM envelope instead of the flattened shape."),
  }),
  async handler(
    client: EloverblikClient,
    input: {
      meteringPointIds: string[];
      from: string;
      to: string;
      aggregation: "Actual" | "Quarter" | "Hour" | "Day" | "Month" | "Year";
      raw?: boolean;
    }
  ) {
    const path = `/api/1/meterdata/gettimeseries/${input.from}/${input.to}/${input.aggregation}`;
    const res = await client.request<{ result: unknown[] }>("POST", path, {
      meteringPoints: { meteringPoint: input.meteringPointIds },
    });

    if (input.raw) return res.result;
    return res.result.map(flattenSeries);
  },
} as const;

interface RawTimeSeriesItem {
  success?: boolean;
  errorCode?: string;
  errorText?: string;
  marketEvaluationPoint?: { mRID?: string | { name?: string } };
  MyEnergyData_MarketDocument?: {
    TimeSeries?: Array<{
      marketEvaluationPoint?: { mRID?: string | { name?: string } };
      "measurement_Unit.name"?: string;
      Period?: Array<{
        resolution?: string;
        timeInterval?: { start?: string; end?: string };
        Point?: Array<{
          position?: string | number;
          "out_Quantity.quantity"?: string | number;
          "out_Quantity.quality"?: string;
        }>;
      }>;
    }>;
  };
}

function flattenSeries(rawItem: unknown) {
  const item = rawItem as RawTimeSeriesItem;
  if (item.success === false) {
    return {
      meteringPointId: extractMeteringPointId(item.marketEvaluationPoint?.mRID),
      success: false,
      errorCode: item.errorCode,
      errorText: item.errorText,
    };
  }

  const series = item.MyEnergyData_MarketDocument?.TimeSeries?.[0];
  const period = series?.Period?.[0];
  const periodStart = period?.timeInterval?.start;
  const periodEnd = period?.timeInterval?.end;
  const resolution = period?.resolution;

  const meteringPointId = extractMeteringPointId(series?.marketEvaluationPoint?.mRID);

  if (!periodStart || !resolution) {
    return {
      meteringPointId,
      unit: series?.["measurement_Unit.name"],
      resolution,
      periodStart,
      periodEnd,
      points: [],
    };
  }

  const startMs = Date.parse(periodStart);
  const stepMs = isoDurationToMs(resolution, startMs);

  const points = (period?.Point ?? []).map((p) => {
    const position = Number(p.position ?? 1);
    const pointStart = stepFromIndex(startMs, resolution, position - 1);
    const pointEnd = stepFromIndex(startMs, resolution, position);
    return {
      start: new Date(pointStart).toISOString(),
      end: new Date(pointEnd).toISOString(),
      quantity: Number(p["out_Quantity.quantity"]),
      quality: p["out_Quantity.quality"],
    };
  });

  // Reference stepMs to keep TS from flagging it unused when only stepFromIndex is used.
  void stepMs;

  return {
    meteringPointId,
    unit: series?.["measurement_Unit.name"],
    resolution,
    periodStart,
    periodEnd,
    points,
  };
}

function extractMeteringPointId(
  mRID: string | { name?: string } | undefined
): string | undefined {
  if (!mRID) return undefined;
  if (typeof mRID === "string") return mRID;
  return mRID.name;
}

const HOUR_MS = 60 * 60 * 1000;
const QUARTER_MS = 15 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function isoDurationToMs(resolution: string, anchorMs: number): number {
  switch (resolution) {
    case "PT15M":
      return QUARTER_MS;
    case "PT1H":
      return HOUR_MS;
    case "P1D":
      return DAY_MS;
    case "P1M":
      // Variable-length; caller should use stepFromIndex for month boundaries.
      return monthsToMs(anchorMs, 1);
    case "P1Y":
      return yearsToMs(anchorMs, 1);
    default:
      return HOUR_MS;
  }
}

function stepFromIndex(anchorMs: number, resolution: string, steps: number): number {
  if (resolution === "P1M") {
    const d = new Date(anchorMs);
    d.setUTCMonth(d.getUTCMonth() + steps);
    return d.getTime();
  }
  if (resolution === "P1Y") {
    const d = new Date(anchorMs);
    d.setUTCFullYear(d.getUTCFullYear() + steps);
    return d.getTime();
  }
  const stepMs = isoDurationToMs(resolution, anchorMs);
  return anchorMs + stepMs * steps;
}

function monthsToMs(anchorMs: number, n: number): number {
  const d = new Date(anchorMs);
  const before = d.getTime();
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.getTime() - before;
}

function yearsToMs(anchorMs: number, n: number): number {
  const d = new Date(anchorMs);
  const before = d.getTime();
  d.setUTCFullYear(d.getUTCFullYear() + n);
  return d.getTime() - before;
}
