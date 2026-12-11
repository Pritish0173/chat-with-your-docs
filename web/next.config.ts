import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const api = process.env.API_URL || "http://127.0.0.1:4000";

const config: NextConfig = {
  agentRules: false,
  turbopack: { root: fileURLToPath(new URL("..", import.meta.url)) },
  // The browser talks only to this origin, so the session cookie is first-party.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${api}/api/:path*` }];
  },
  // Uploads are up to 15 MB; answers can take a while.
  experimental: { proxyTimeout: 120_000, agentUpgrade: false },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default config;
