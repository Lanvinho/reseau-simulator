import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // Chemins relatifs : permet de charger le build via file:// dans Electron.
  base: './',
  plugins: [react()],
})
