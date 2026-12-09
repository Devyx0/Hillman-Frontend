import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    // Relative asset URLs: the built app also works under a sub-path (e.g. GitHub Pages). Hash routing keeps routes client-side.
    base: './',
    plugins: [react(), tailwindcss()],
    server: {
      // Dev server reachable through the ngrok tunnel.
      allowedHosts: ['unhauled-mui-pharmacodynamical.ngrok-free.dev'],
      // Opened through the tunnel, the app calls the API at <origin>/api (src/api/config.ts): forwarded to the local API.
      proxy: env.VITE_API_URL
        ? {
            '/api': {
              target: env.VITE_API_URL,
              changeOrigin: true,
              rewrite: (path: string) => path.replace(/^\/api/, ''),
            },
          }
        : undefined,
    },
  }
})
