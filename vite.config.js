import { defineConfig, loadEnv } from 'vite';

// Runs api/songs.js during `npm run dev`; Vercel ignores this when deployed
const localApi = () => ({
  name: 'local-api',
  apply: 'serve',
  configureServer(server) {
    Object.assign(process.env, loadEnv('development', process.cwd(), ''));
    server.middlewares.use('/api/songs', async (req, res) => {
      res.status = code => { res.statusCode = code; return res; };
      res.json = data => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(data));
      };
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        req.body = body ? JSON.parse(body) : {};
        const { default: handler } = await server.ssrLoadModule('/api/songs.js');
        await handler(req, res);
      } catch (e) {
        console.error(`[local-api] ${req.method} ${req.url} failed:`, e);
        res.status(500).json({ error: e.message });
      }
    });
  }
});

export default defineConfig({
  plugins: [localApi()],
  esbuild: { jsx: 'automatic' }
});
