import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte()],

  server: {
    proxy: {
      '/api/audit': {
        target: 'http://localhost:3002',
        changeOrigin: true,
      },
      '/api/realtime': {
        target: 'http://localhost:3002',
        changeOrigin: true,
      },
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
        rewrite: (path) => '/web-lab-3' + path
      }
    }
  }
})