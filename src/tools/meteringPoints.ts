import { z } from "zod";
import type { EloverblikClient } from "../client/eloverblik.ts";

const meteringPointIdsSchema = z
  .array(z.string().min(1))
  .min(1, "At least one meteringPointId is required");

export const listMeteringPoints = {
  name: "list_metering_points",
  description:
    "List the user's electricity metering points (meters) registered at ElOverblik. Returns id, address, type, and status for each meter. Set includeAll=true to also include child / related metering points (rarely needed).",
  inputSchema: z.object({
    includeAll: z
      .boolean()
      .optional()
      .describe("Include child / related metering points. Default: false."),
  }),
  async handler(client: EloverblikClient, input: { includeAll?: boolean }) {
    const includeAll = input.includeAll ?? false;
    const res = await client.request<{ result: unknown }>(
      "GET",
      `/api/1/meteringpoints/meteringpoints?includeAll=${includeAll}`
    );
    return res.result;
  },
} as const;

export const getMeteringPointDetails = {
  name: "get_metering_point_details",
  description:
    "Get detailed information (address, type, status, grid operator, etc.) for one or more metering points by id.",
  inputSchema: z.object({
    meteringPointIds: meteringPointIdsSchema.describe(
      "Array of metering point ids (18-digit GSRN). Get them from list_metering_points."
    ),
  }),
  async handler(
    client: EloverblikClient,
    input: { meteringPointIds: string[] }
  ) {
    const res = await client.request<{ result: unknown }>(
      "POST",
      `/api/1/meteringpoints/meteringpoint/getdetails`,
      { meteringPoints: { meteringPoint: input.meteringPointIds } }
    );
    return res.result;
  },
} as const;
