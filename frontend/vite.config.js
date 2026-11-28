import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the app runs on :5173 and proxies /api to the backend (default http://localhost:3000).
// Override with API_TARGET, e.g.  API_TARGET=http://localhost:3100 npm run dev
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': process.env.API_TARGET || 'http://localhost:3000', '/auth': process.env.API_TARGET || 'http://localhost:3000' } }, // /auth = Google's return trip
});
