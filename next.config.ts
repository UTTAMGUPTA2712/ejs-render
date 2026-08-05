import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  // esbuild ships a native per-platform binary; bundling it (the default for
  // Route Handler dependencies) breaks because that binary isn't valid module
  // source. Keep it as a native `require()` instead of trying to bundle it.
  serverExternalPackages: ["esbuild"],
};

export default nextConfig;
