import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // ORT loads its native binding and shared library dynamically. Ship Linux
  // binaries only on Vercel, never model files or other platforms' libraries.
  ...(process.platform === "linux" ? {
    outputFileTracingIncludes: {
      "/api/earbud/translate": [
        // Transformers uses createRequire, which the Next.js tracer cannot
        // follow through the native bridge and its CommonJS dependency.
        "./node_modules/onnxruntime-node/package.json",
        "./node_modules/onnxruntime-node/dist/**/*.js",
        "./node_modules/onnxruntime-node/bin/napi-v6/linux/**/*",
        "./node_modules/onnxruntime-common/package.json",
        "./node_modules/onnxruntime-common/dist/cjs/**/*",
      ],
    },
    outputFileTracingExcludes: {
      "/api/earbud/translate": [
        "./node_modules/onnxruntime-node/bin/napi-v6/{darwin,win32}/**/*",
        "./node_modules/onnxruntime-web/dist/*.wasm",
      ],
    },
  } : {}),
  async headers() {
    return [
      {
        source: "/compat/:path*",
        headers: [{ key: "Cache-Control", value: "no-store, max-age=0" }],
      },
      {
        source: "/intake",
        headers: [{ key: "Cache-Control", value: "no-store, max-age=0" }],
      },
      {
        source: "/secret",
        headers: [{ key: "Cache-Control", value: "no-store, max-age=0" }],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;