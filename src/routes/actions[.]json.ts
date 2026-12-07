import { createFileRoute } from "@tanstack/react-router";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Action-Version, X-Blockchain-Ids",
  "Content-Type": "application/json",
  "X-Action-Version": "2.1.3",
  "X-Blockchain-Ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};

const body = {
  rules: [
    { pathPattern: "/blink", apiPath: "/api/actions/eject" },
    { pathPattern: "/eject/**", apiPath: "/api/actions/eject" },
    { pathPattern: "/api/actions/eject", apiPath: "/api/actions/eject" },
  ],
};

export const Route = createFileRoute("/actions.json")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers }),
      GET: async () => Response.json(body, { headers }),
    },
  },
});
