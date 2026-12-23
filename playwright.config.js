import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 40_000,
  expect: { timeout: 6_000 },
  fullyParallel: true,
  workers: 3,
  retries: 0,
  reporter: [['list']],
});
