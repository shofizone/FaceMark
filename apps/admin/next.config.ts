import type { NextConfig } from 'next';

const config: NextConfig = {
  // onnxruntime-web ships WASM binaries that must not go through the server bundler.
  serverExternalPackages: ['onnxruntime-web'],
  webpack: (cfg) => {
    // The browser build has no need for node polyfills that ORT probes for.
    cfg.resolve.fallback = { ...cfg.resolve.fallback, fs: false, path: false, crypto: false };
    return cfg;
  },
};

export default config;
