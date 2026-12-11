import type { NextConfig } from "next";

const config: NextConfig = {
  // Static files in out/ for Cloudflare Pages: the app has no server code. trailingSlash writes learn/index.html,
  // so /learn works on any static server, the local check included.
  output: "export",
  trailingSlash: true,
  // `npm run typecheck` (tsc 7) is the type gate; next build's own checker targets the older TypeScript API.
  typescript: { ignoreBuildErrors: true },
};

export default config;
