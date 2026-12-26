import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { prepareGameAssets } from './scripts/prepare-game-assets.mjs';

const SHIMS_DIR = path.resolve(__dirname, 'src/runtime/shims');

const EXACT_MODULE_SHIMS: Record<string, string> = {
  'node:fs': 'fs.ts',
  fs: 'fs.ts',
  'node:path': 'path.ts',
  path: 'path.ts',
  'node:url': 'url.ts',
  url: 'url.ts',
  'node:crypto': 'crypto.ts',
  crypto: 'crypto.ts',
  'node:os': 'os.ts',
  os: 'os.ts',
  'node:worker_threads': 'worker_threads.ts',
  worker_threads: 'worker_threads.ts',
  'node:child_process': 'child_process.ts',
  child_process: 'child_process.ts',
  'node:http': 'noop_net.ts',
  http: 'noop_net.ts',
  'node:net': 'noop_net.ts',
  net: 'noop_net.ts',
  'node:dgram': 'noop_net.ts',
  dgram: 'noop_net.ts',
  'node:vm': 'noop_net.ts',
  vm: 'noop_net.ts',
  '@kmamal/sdl': 'sdl.ts',
  '@kmamal/gl': 'gl.ts',
  pngjs: 'pngjs.ts',
};

const DIRT_FILE_SHIMS: Record<string, string> = {
  'ogg_decoder.js': 'ogg_decoder.ts',
  'world_worker_pool.js': 'world_worker_pool.ts',
  'network.js': 'network.ts',
  'sdl-env.js': 'sdl-env.ts',
};

function shroudBrowserShimsPlugin(): Plugin {
  return {
    name: 'shroud-browser-shims',
    enforce: 'pre',
    resolveId(source, importer) {
      if (EXACT_MODULE_SHIMS[source]) {
        return path.join(SHIMS_DIR, EXACT_MODULE_SHIMS[source]);
      }
      if (importer && importer.includes(`${path.sep}DIRT${path.sep}`)) {
        const base = path.posix.basename(source.replace(/\\/g, '/'));
        if (DIRT_FILE_SHIMS[base]) {
          return path.join(SHIMS_DIR, DIRT_FILE_SHIMS[base]);
        }
      }
      return null;
    },
  };
}

function prepareGameAssetsPlugin(): Plugin {
  let ran = false;
  const runOnce = () => {
    if (ran) return;
    ran = true;
    const packPath = path.resolve(__dirname, 'public/game-pack.bin');
    const idxPath = path.resolve(__dirname, 'public/game-pack.json');
    if (process.env.NODE_ENV === 'production' || !fs.existsSync(packPath) || !fs.existsSync(idxPath)) {
      prepareGameAssets({ quiet: false });
    }
  };
  return {
    name: 'prepare-game-assets',
    buildStart() {
      runOnce();
    },
    configureServer() {
      runOnce();
    },
  };
}

export default defineConfig(() => {
  return {
    // Relative base ensures GitHub Pages subpath hosting (/<repo>/) resolves all assets, icons, and SW cleanly.
    base: process.env.VITE_BASE_URL || './',
    plugins: [
      shroudBrowserShimsPlugin(),
      prepareGameAssetsPlugin(),
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: './',
          name: 'shroudOS',
          short_name: 'shroudOS',
          description: '1993 analog horror exploration game built on shroudOS. Play fullscreen on PC and mobile with offline support.',
          theme_color: '#090b0e',
          background_color: '#090b0e',
          display: 'fullscreen',
          orientation: 'landscape',
          start_url: './',
          scope: './',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 32 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,json,bin}'],
          globIgnores: ['**/game/**', '**/audio_worker-*.js', '**/save_worker-*.js'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    build: {
      target: 'esnext',
      chunkSizeWarningLimit: 3000,
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', 'gl-matrix', 'fast-png'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
        '@game': path.resolve(__dirname, 'DIRT'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
