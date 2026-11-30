import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// In development the app calls /api/... and Vite forwards it to the backend on port 4000.
// For test/production set VITE_API_URL (see .env.example).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4000',
      '/ws': { target: 'http://127.0.0.1:4000', ws: true },
      '/socket.io': { target: 'http://127.0.0.1:4000', ws: true },
    },
  },
});
