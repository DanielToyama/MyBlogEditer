import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: './' —— 全部资源走相对路径，配合前端相对 fetch，
// 无论挂在根路径还是任何子路径（内网穿透）都能正常工作。
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      '/api': 'http://127.0.0.1:4870',
    },
  },
  build: {
    outDir: 'dist',
  },
});
