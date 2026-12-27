import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true
  },
  build: {
    // The Firebase SDK (auth + Firestore) is one large vendor chunk that the app needs at start-up.
    chunkSizeWarningLimit: 800,
    // Vendor code goes into its own chunks so the app code can change without re-downloading it.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react-vendor'
          if (/[\\/]node_modules[\\/](@firebase|firebase|idb)[\\/]/.test(id)) return 'firebase-vendor'
          if (/[\\/]node_modules[\\/]lucide-react[\\/]/.test(id)) return 'icons-vendor'
          return undefined
        }
      }
    }
  }
})
