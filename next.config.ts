import type { NextConfig } from "next";

const config: NextConfig = {
  // `npm run typecheck` (tsc 7) is the type gate; next build's own checker targets the older TypeScript API.
  typescript: { ignoreBuildErrors: true },
};

export default config;
