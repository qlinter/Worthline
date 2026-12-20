import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8765' } },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: { chartCore: ['echarts/core', 'zrender'], react: ['react', 'react-dom/client'] },
      },
    },
  },
})
