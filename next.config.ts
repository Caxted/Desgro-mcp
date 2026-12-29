import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* This app is entirely dynamic (live Sheets/Calendar data, auth-gated MCP
   * endpoint) — nothing here should be statically cached, so the newer
   * cache-components model just gets in the way. */

  /* Making PDFs: the library reads its own files, and the fonts have to travel with the chat's server function. */
  serverExternalPackages: ["pdfkit"],
  outputFileTracingIncludes: { "/api/chat": ["./assets/fonts/*.ttf"] },

  /* No other site may show this one inside a frame, so nobody can trick the owner into pressing Allow or Approve. */
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    },
  ],
};

export default nextConfig;
