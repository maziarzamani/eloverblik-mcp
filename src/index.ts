import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { EloverblikClient } from "./client/eloverblik.ts";
import { createServer } from "./server.ts";

async function main() {
  const refreshToken = process.env.ELOVERBLIK_REFRESH_TOKEN;
  if (!refreshToken) {
    process.stderr.write(
      "[eloverblik-mcp] ELOVERBLIK_REFRESH_TOKEN env var is not set. " +
        "Generate a refresh token at eloverblik.dk → Profil → Datadeling, then configure it in your Claude Code plugin settings.\n"
    );
    process.exit(1);
  }

  const client = new EloverblikClient({ refreshToken });
  const server = createServer(client);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(
    `[eloverblik-mcp] fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`
  );
  process.exit(1);
});
