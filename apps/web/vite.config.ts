import basicSsl from '@vitejs/plugin-basic-ssl';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = process.env.CONVOY_API ?? 'http://127.0.0.1:8787';
const proxy = { '/api': api, '/uploads': api };

export default defineConfig(({ mode }) => ({
  // `npm run dev:https -w @convoy/web` serves over HTTPS on your LAN, so a
  // phone can use GPS (browsers only allow geolocation on secure origins).
  plugins: [react(), tailwindcss(), ...(mode === 'https' ? [basicSsl()] : [])],
  server: { port: 5173, proxy },
  preview: { port: 4173, proxy },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
}));
