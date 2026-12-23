import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // Modelos de Blender (src/assets/models, importados con ?inline como data URL).
  assetsInclude: ['**/*.glb'],
  build: {
    target: 'es2022',
    // Un solo módulo a propósito (build-single lo incrusta y falla si aparece un trozo aparte).
    chunkSizeWarningLimit: 2500,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Las partidas simuladas de varios días tardan 1-3 s; con la máquina ocupada (renders de Blender,
    // navegadores) pasaban de los 5 s por defecto y fallaban sin motivo.
    testTimeout: 20000,
  },
} as Parameters<typeof defineConfig>[0]);
