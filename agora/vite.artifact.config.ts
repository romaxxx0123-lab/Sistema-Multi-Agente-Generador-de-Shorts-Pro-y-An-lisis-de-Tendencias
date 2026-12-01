// Build para la página publicada: el juego en un solo archivo propio; three.js se carga aparte (import map a su CDN).
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: {
    target: 'es2022', outDir: 'dist-artifact', emptyOutDir: true, chunkSizeWarningLimit: 1500, modulePreload: false,
    rollupOptions: {
      external: ['three', /^three\/examples\/jsm\//],
      output: { entryFileNames: 'assets/agora.js', assetFileNames: 'assets/agora[extname]' },
    },
  },
});
