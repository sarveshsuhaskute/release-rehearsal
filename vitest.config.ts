import { defineConfig } from 'vitest/config';

// The slow tests start databases, servers and browsers, so few of them run at the same time.
const slow = { testTimeout: 480_000, hookTimeout: 120_000 };

export default defineConfig({
  test: {
    reporters: ['verbose'],
    coverage: {
      provider: 'v8',
      include: ['packages/core/src/**/*.ts', 'packages/cli/src/**/*.ts', 'benchmark/{chart,scoring}.ts'],
      reporter: ['text', 'json-summary'],
      // The test run fails when coverage drops below these values.
      thresholds: { statements: 88, branches: 74, functions: 86, lines: 90 },
    },
    projects: [
      { test: { name: 'unit', include: ['packages/*/test/unit/**/*.test.ts', 'benchmark/**/*.test.ts'], sequence: { groupOrder: 0 } } },
      { test: { name: 'integration', include: ['packages/*/test/integration/**/*.test.ts'], ...slow, maxWorkers: 2, sequence: { groupOrder: 1 } } },
      { test: { name: 'e2e', include: ['packages/*/test/e2e/**/*.test.ts'], ...slow, maxWorkers: 1, sequence: { groupOrder: 2 } } },
    ],
  },
});
