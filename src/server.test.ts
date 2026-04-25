import { describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { EloverblikClient } from "./client/eloverblik.ts";
import { createServer } from "./server.ts";

async function connectServer(
  responder: (input: { url: string; init?: RequestInit }) => Response | Promise<Response>
) {
  let tokenServed = false;
  const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (!tokenServed && url.endsWith("/api/Token")) {
      tokenServed = true;
      return Response.json({ result: "access-jwt" });
    }
    return responder({ url, init });
  };
  const client = new EloverblikClient({ refreshToken: "rt", fetch: fetchFn });
  const server = createServer(client);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcpClient = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), mcpClient.connect(b)]);
  return { mcpClient };
}

describe("MCP server", () => {
  test("lists all five tools", async () => {
    const { mcpClient } = await connectServer(() => Response.json({ result: [] }));
    const tools = await mcpClient.listTools();
    const names = tools.tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "get_charges",
        "get_meter_readings",
        "get_metering_point_details",
        "get_time_series",
        "list_metering_points",
      ].sort()
    );
  });

  test("list_metering_points tool returns flattened JSON in text content", async () => {
    const fakePoints = [{ meteringPointId: "571313100000000001" }];
    const { mcpClient } = await connectServer(() =>
      Response.json({ result: fakePoints })
    );

    const res = await mcpClient.callTool({
      name: "list_metering_points",
      arguments: {},
    });
    const content = (res.content as Array<{ type: string; text: string }>)[0]!;
    expect(content.type).toBe("text");
    expect(JSON.parse(content.text)).toEqual(fakePoints);
  });

  test("returns an error result when the upstream is down", async () => {
    const { mcpClient } = await connectServer(
      () => new Response("boom", { status: 500 })
    );
    const res = await mcpClient.callTool({
      name: "list_metering_points",
      arguments: {},
    });
    expect(res.isError).toBe(true);
    const text = (res.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain("UPSTREAM_UNAVAILABLE");
  });
});
