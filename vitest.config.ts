import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts', 'server/**/*.test.ts'],
    environment: 'node',
    // Commands that can move funds refuse before reading a key while this is set (docs/decisions/0029-live-switch.md).
    // Tests that run a live path pass their own environment with the live switch and a fake chain.
    env: { TAMBAT_SAPU_KERING: '1', TAMBAT_ANCHOR_KERING: '1' },
    reporters: process.env.CI ? ['dot'] : ['default'],
  },
});
