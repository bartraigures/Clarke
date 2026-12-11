import { defineConfig } from 'vitest/config';

// The trajectory planners are heavy; give them room on a busy machine.
export default defineConfig({ test: { testTimeout: 60_000 } });
