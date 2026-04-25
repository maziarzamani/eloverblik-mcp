import { z } from "zod";
import type { EloverblikClient } from "../client/eloverblik.ts";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be ISO-8601 YYYY-MM-DD");

export const getMeterReadings = {
  name: "get_meter_readings",
  description:
    "Get raw meter register readings (cumulative kWh) for one or more metering points within a date range. " +
    "Dates are ISO-8601 (YYYY-MM-DD); the `to` date is EXCLUSIVE.",
  inputSchema: z.object({
    meteringPointIds: z
      .array(z.string().min(1))
      .min(1)
      .describe("Array of metering point ids (18-digit GSRN)."),
    from: isoDate.describe("Start date, inclusive (YYYY-MM-DD)."),
    to: isoDate.describe("End date, EXCLUSIVE (YYYY-MM-DD)."),
  }),
  async handler(
    client: EloverblikClient,
    input: { meteringPointIds: string[]; from: string; to: string }
  ) {
    const path = `/api/1/meterdata/getmeterreadings/${input.from}/${input.to}`;
    const res = await client.request<{ result: unknown }>("POST", path, {
      meteringPoints: { meteringPoint: input.meteringPointIds },
    });
    return res.result;
  },
} as const;
