import { defineConfig } from 'vitest/config';

const slow = { testTimeout: 240_000, hookTimeout: 120_000, fileParallelism: false };

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['packages/*/test/unit/**/*.test.ts', 'benchmark/**/*.test.ts'] } },
      { test: { name: 'integration', include: ['packages/*/test/integration/**/*.test.ts'], ...slow } },
      { test: { name: 'e2e', include: ['packages/*/test/e2e/**/*.test.ts'], ...slow } },
    ],
  },
});
