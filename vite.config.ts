import { defineConfig } from 'vitest/config';
import { loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

function devApiPlugin(): Plugin {
  return {
    name: 'campus-presence-dev-api',
    configureServer(server) {
      const env = loadEnv(server.config.mode, process.cwd(), '');
      for (const [k, v] of Object.entries(env)) {
        if (!(k in process.env) && typeof v === 'string') process.env[k] = v;
      }
      server.middlewares.use('/api', async (req, res, next) => {
        const cleanPath = (req.url ?? '/').split('?')[0].replace(/^\/+/, '');
        const filePath = resolve(process.cwd(), 'api', `${cleanPath}.ts`);
        if (!existsSync(filePath)) return next();
        try {
          const mod = (await server.ssrLoadModule(`/api/${cleanPath}.ts`)) as {
            POST?: (r: Request) => Promise<Response>;
            GET?: (r: Request) => Promise<Response>;
          };
          const handler = req.method === 'GET' ? mod.GET : mod.POST;
          if (!handler) {
            res.statusCode = 405;
            res.end('Method not allowed');
            return;
          }
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          const origin = `http://${req.headers.host || 'localhost:5173'}`;
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === 'string') headers.set(k, v);
            else if (Array.isArray(v)) headers.set(k, v.join(', '));
          }
          const webReq = new Request(`${origin}/api/${req.url?.replace(/^\/+/, '') ?? ''}`, {
            method: req.method ?? 'POST',
            headers,
            body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
          });
          const webRes = await handler(webReq);
          res.statusCode = webRes.status;
          webRes.headers.forEach((v, k) => res.setHeader(k, v));
          const buf = Buffer.from(await webRes.arrayBuffer());
          res.end(buf);
        } catch (err) {
          console.error('Dev API error:', err);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Local API execution error' }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), devApiPlugin()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('exceljs')) return 'excel';
            if (id.includes('@supabase')) return 'supabase';
            if (id.includes('motion')) return 'motion';
          }
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
  },
});
