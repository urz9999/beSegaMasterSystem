import { defineConfig } from 'vite';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export default defineConfig({
  css: {
    preprocessorOptions: {
      scss: {
        api: 'modern-compiler'
      }
    }
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
      '@core': resolve(__dirname, './src/core'),
      '@main': resolve(__dirname, './src/main.ts')
    }
  },
  build: {
    outDir: resolve(__dirname, './dist'),
    minify: 'esbuild',
    sourcemap: true,
    rollupOptions: {
      input: {
        main: resolve(__dirname, './src/ui/index.html')
      },
      output: {
        manualChunks: {
          'emulator-core': [
            './src/core/Z80.ts',
            './src/core/VDP.ts',
            './src/core/PSG.ts',
            './src/core/Emulator.ts'
          ]
        }
      }
    }
  },
  server: {
    port: 3000,
    open: '/src/ui/index.html'
  }
});
