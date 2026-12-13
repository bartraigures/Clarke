import { defineConfig } from 'vite';

// Agent worktrees (.claude/worktrees) and raw data (data-src) hold tens of gigabytes; the dev server must not watch them.
export default defineConfig({
  server: { watch: { ignored: ['**/.claude/**', '**/data-src/**'] } },
});
