import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {transformCssForLegacyTv} from './webos/compat-css.mjs';

export default defineConfig(() => {
  const target = process.env.JELLYFLOW_TARGET || 'web';
  const isWebOS = target === 'webos';
  const isAndroidTV = target === 'android-tv';
  const outDir = isWebOS ? 'dist-webos' : 'dist';

  return {
    base: isWebOS || isAndroidTV ? './' : '/',
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into outDir so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, outDir);
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }

          // Lower Tailwind v4 CSS (@layer, standalone transforms, dvh, :where, :has)
          // for older Smart TV Chromium engines (LG webOS 4–24 & older Android TV WebViews).
          if (isWebOS || isAndroidTV) {
            const assetsDir = path.join(distDir, 'assets');
            if (fs.existsSync(assetsDir)) {
              for (const entry of fs.readdirSync(assetsDir)) {
                if (!entry.endsWith('.css')) continue;
                const cssPath = path.join(assetsDir, entry);
                const rawCss = fs.readFileSync(cssPath, 'utf8');
                const compatCss = transformCssForLegacyTv(rawCss, {
                  legacyFocusFallback: isWebOS,
                  tvScale: isWebOS,
                });
                fs.writeFileSync(cssPath, compatCss, 'utf8');
              }
            }
          }
        },
      },
    ],
    build: isWebOS
      ? {
          outDir,
          target: 'es2019',
          cssTarget: 'chrome68',
          cssCodeSplit: false,
          rollupOptions: {
            output: {
              format: 'iife' as const,
              inlineDynamicImports: true,
              entryFileNames: 'assets/jellyflow.js',
              assetFileNames: 'assets/[name][extname]',
            },
          },
        }
      : isAndroidTV
      ? {
          outDir,
          target: 'es2020',
          cssTarget: 'chrome80',
        }
      : undefined,
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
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
