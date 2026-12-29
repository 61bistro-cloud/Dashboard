import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
  // pdfjs-dist must run as an external Node module on Vercel serverless,
  // otherwise the bundler mangles its dynamic worker imports.
  // SSH2 loads optional native assets through Node; keep the established client
  // outside Turbopack's ESM chunks, like the PDF worker and Google SDK above.
  serverExternalPackages: [
    "pdfjs-dist",
    "googleapis",
    "ssh2-sftp-client",
    "ssh2",
  ],
};

export default createNextIntlPlugin("./i18n/request.ts")(nextConfig);
