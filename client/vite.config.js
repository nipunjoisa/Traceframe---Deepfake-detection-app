import { defineConfig } from 'vite'; import react from '@vitejs/plugin-react';
// E2E_API_PROXY lets a second client talk to a second API, for testing another start mode beside a running stack.
const api = process.env.E2E_API_PROXY || 'http://localhost:8000';
export default defineConfig({ plugins: [react()], server: { port: 5173, proxy: { '/api': api, '/health': api } } });
