import { defineConfig } from 'vite';

// Em producao a Netlify Function declara o proprio path /api/* (config.path),
// entao nao precisa de redirect. No dev, "netlify dev" sobe o Vite e ja serve
// as functions sob /api automaticamente. O proxy abaixo so e usado se voce
// rodar "vite" puro apontando pra um "netlify functions:serve" na porta 8888.
export default defineConfig({
  build: { outDir: 'dist' },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8888', changeOrigin: true },
    },
  },
});
