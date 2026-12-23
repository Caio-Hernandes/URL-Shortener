import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Página e API no mesmo endereço: o cookie de login funciona sem CORS.
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
});
