import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* This app is entirely dynamic (live Sheets/Calendar data, auth-gated MCP
   * endpoint) — nothing here should be statically cached, so the newer
   * cache-components model just gets in the way. */
};

export default nextConfig;
