import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { EloverblikClient, EloverblikError } from "./client/eloverblik.ts";
import {
  listMeteringPoints,
  getMeteringPointDetails,
} from "./tools/meteringPoints.ts";
import { getCharges } from "./tools/charges.ts";
import { getTimeSeries } from "./tools/timeSeries.ts";
import { getMeterReadings } from "./tools/meterReadings.ts";

export const SERVER_NAME = "eloverblik";
export const SERVER_VERSION = "0.1.0";

interface Tool<Input> {
  name: string;
  description: string;
  inputSchema: { shape: Record<string, unknown> };
  handler: (client: EloverblikClient, input: Input) => Promise<unknown>;
}

export function createServer(client: EloverblikClient): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  registerTool(server, client, listMeteringPoints);
  registerTool(server, client, getMeteringPointDetails);
  registerTool(server, client, getCharges);
  registerTool(server, client, getTimeSeries);
  registerTool(server, client, getMeterReadings);

  return server;
}

function registerTool<Input>(
  server: McpServer,
  client: EloverblikClient,
  tool: Tool<Input>
) {
  server.registerTool(
    tool.name,
    {
      description: tool.description,
      inputSchema: tool.inputSchema.shape as never,
    },
    (async (input: Input) => {
      try {
        const result = await tool.handler(client, input);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (err) {
        const message =
          err instanceof EloverblikError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : String(err);
        return {
          content: [{ type: "text" as const, text: message }],
          isError: true,
        };
      }
    }) as never
  );
}
