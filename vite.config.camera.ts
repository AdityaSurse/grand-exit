import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    minify: true,
    lib: {
      entry: resolve(__dirname, 'src/camera/hook.ts'),
      name: 'GrandExitCameraHook',
      formats: ['iife'],
      fileName: () => 'camera-hook.js'
    }
  }
});
