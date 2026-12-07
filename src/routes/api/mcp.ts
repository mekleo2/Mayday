import { createFileRoute } from "@tanstack/react-router";
import { mcpHandler } from "@/lib/mcp/handler";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version",
};

async function handle(request: Request) {
  const response = await mcpHandler(request);
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: cors }),
      POST: async ({ request }) => handle(request),
      GET: async ({ request }) => handle(request),
      DELETE: async ({ request }) => handle(request),
    },
  },
});
