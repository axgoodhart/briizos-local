import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { readFile, writeFile, rename } from 'fs/promises';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { validateLibrary } from './src/briizy/routineModel.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ==== BRIIZY STAGE SAVE (dev server only) ====
const LAYOUT_CSS = resolve(__dirname, 'src/briizy/briizy.css');
const LAYOUT_NAME = /^--briizy-[a-z-]+$/;
const LAYOUT_VALUE = /^-?\d+(\.\d+)?(px|%|ms|s)?$/;

/** The stage at /briizy-stage.html posts slider values here; they land on the matching lines of the BRIIZY LAYOUT block. */
function briizyStageSave() {
  return {
    name: 'briizy-stage-save',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__briizy-stage/routines', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"error":"POST only"}'); return; }
        try {
          let body = '';
          for await (const chunk of req) {
            body += chunk;
            if (body.length > 2000000) throw new Error('The routine library is too large. Export fewer routines at a time.');
          }
          const library = validateLibrary(JSON.parse(body));
          const path = resolve(__dirname, 'src/briizy/routines.json');
          const temporary = `${path}.writing`;
          await writeFile(temporary, `${JSON.stringify(library, null, 2)}\n`);
          await rename(temporary, path);
          res.end(JSON.stringify({ saved: true }));
        } catch (error) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: error.message }));
        }
      });
      server.middlewares.use('/__briizy-stage/layout', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; res.end('{"error":"POST only"}'); return; }
        try {
          let body = '';
          for await (const chunk of req) body += chunk;
          const values = JSON.parse(body).values || {};
          let css = await readFile(LAYOUT_CSS, 'utf8');
          const written = [];
          for (const [name, value] of Object.entries(values)) {
            if (!LAYOUT_NAME.test(name) || !LAYOUT_VALUE.test(String(value))) continue;
            const line = new RegExp(`^(\\s*${name}:\\s*)[^;]+;`, 'm');
            if (!line.test(css)) continue;
            css = css.replace(line, `$1${value};`);
            written.push(name);
          }
          await writeFile(LAYOUT_CSS, css);
          res.end(JSON.stringify({ written }));
        } catch (error) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: error.message }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), briizyStageSave()],
  base: './',
  resolve: {
    // The renderer only needs Theme Studio's in-memory CSS parser. Keep the
    // full PostCSS entry (and its optional Node file/source-map modules) on
    // the Electron/script side even if a future renderer file imports it.
    alias: [
      {
        find: /^postcss$/,
        replacement: resolve(__dirname, 'src/theme/postcssBrowser.js'),
      },
    ],
    dedupe: [
      'react',
      'react-dom',
      'react-reconciler',
      'scheduler',
      'three',
      '@react-three/fiber',
      '@react-three/drei',
      '@react-three/postprocessing',
    ],
  },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-reconciler',
      'three',
      '@react-three/fiber',
      '@react-three/drei',
    ],
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      // Two entries: the workspace window and the transparent briizy overlay.
      // The overlay is a separate document so it can stay tiny and keep a much
      // tighter CSP than the main app, which has to allow embedded content.
      input: {
        main: resolve(__dirname, 'index.html'),
        briizy: resolve(__dirname, 'briizy.html'),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    fs: {
      allow: ['.'],
    },
    watch: {
      // Prevent backend virtualenv/package churn from triggering Vite full reloads.
      ignored: [
        '**/agent/.venv/**',
        '**/agent/.langgraph_api/**',
        '**/agent/.deer-flow/**',
        '**/agent/**/__pycache__/**',
      ],
    },
  }
});
