import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 生产构建为纯静态资源，由 server.mjs / 容器镜像托管。
// 不引入额外运行时依赖，保证 3 Mbps + 120ms RTT 冷开下首办 < 1.2s。
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    target: 'es2020',
    cssCodeSplit: false,
    sourcemap: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 900,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
});
