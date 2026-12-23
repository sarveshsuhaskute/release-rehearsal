import { defineConfig } from 'vitest/config';

// Each of these tests starts databases, servers and browsers, so few run at the same time.
const slow = { testTimeout: 480_000, hookTimeout: 120_000 };

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['packages/*/test/unit/**/*.test.ts', 'benchmark/**/*.test.ts'] } },
      { test: { name: 'integration', include: ['packages/*/test/integration/**/*.test.ts'], ...slow, maxWorkers: 2 } },
      { test: { name: 'e2e', include: ['packages/*/test/e2e/**/*.test.ts'], ...slow, maxWorkers: 1 } },
    ],
  },
});
