import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [vue()],
  resolve: { alias: { '@': fileURLToPath(new URL('./web/src', import.meta.url)) } },
  test: {
    projects: [
      // Server, sync and API tests: no database, no network.
      { test: { name: 'node', include: ['tests/**/*.test.ts'], environment: 'node' } },
      // Vue components with Testing Library; the API is mocked with MSW.
      {
        test: {
          name: 'web',
          include: ['web/tests/**/*.test.ts'],
          environment: 'jsdom',
          setupFiles: ['web/tests/setup.ts'],
        },
      },
    ],
  },
});
