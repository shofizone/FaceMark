import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.spec.ts', 'src/**/*.spec.ts'],
    // Integration tests share one Postgres database, so they must not interleave.
    fileParallelism: false,
    setupFiles: ['test/setup.ts'],
    testTimeout: 30_000,
  },
  plugins: [
    // NestJS decorators need a real TS transform; esbuild alone drops the metadata.
    swc.vite({ module: { type: 'es6' } }),
  ],
});
