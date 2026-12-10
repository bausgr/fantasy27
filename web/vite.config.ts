import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// The Vue admin app (this folder) is served under /admin; the Nuxt player app owns the rest of the site.
// Kept here, not in the project root, because Nuxt refuses a root vite.config.ts.
// `npm run dev` runs Vite in middleware mode inside Express (src/server.ts); `npm run build` writes the app
// to dist/web, which the compiled server serves at /admin.
export default defineConfig({
  base: '/admin/',
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [vue(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: { outDir: fileURLToPath(new URL('../dist/web', import.meta.url)), emptyOutDir: true },
});
