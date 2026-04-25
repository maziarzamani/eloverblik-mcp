import { z } from "zod";
import type { EloverblikClient } from "../client/eloverblik.ts";

export const getCharges = {
  name: "get_charges",
  description:
    "Get tariffs, subscriptions, and fees applied to one or more metering points. Useful for understanding how the customer's electricity bill is composed.",
  inputSchema: z.object({
    meteringPointIds: z
      .array(z.string().min(1))
      .min(1)
      .describe(
        "Array of metering point ids (18-digit GSRN). Get them from list_metering_points."
      ),
  }),
  async handler(
    client: EloverblikClient,
    input: { meteringPointIds: string[] }
  ) {
    const res = await client.request<{ result: unknown }>(
      "POST",
      `/api/1/meteringpoints/meteringpoint/getcharges`,
      { meteringPoints: { meteringPoint: input.meteringPointIds } }
    );
    return res.result;
  },
} as const;
