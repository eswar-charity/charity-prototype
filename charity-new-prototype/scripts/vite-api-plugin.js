// Runs the /api functions inside the Vite dev server, so `npm run dev` works without the Vercel CLI.
// Dev only: on Vercel the same files in /api run as real serverless functions.
import { loadEnv } from 'vite'

export default function apiPlugin() {
  return {
    name: 'charity-dev-api',
    apply: 'serve',
    configureServer(server) {
      if (process.env.VITEST) return
      // Server-only secrets (SUPABASE_*, MUX_*) come from .env.local / .env.<mode>; they are never exposed to the browser.
      for (const [k, v] of Object.entries(loadEnv(server.config.mode, server.config.root, ''))) process.env[k] ??= v

      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost')
        if (!url.pathname.startsWith('/api/')) return next()
        const name = url.pathname.slice(5)
        const demo = process.env.CONVERSATIONS_DEMO === '1'

        if (demo && req.method === 'PUT' && name.startsWith('demo-upload/')) { // stands in for the Mux upload URL
          req.resume(); req.on('end', () => { res.statusCode = 200; res.end() }); return
        }
        if (demo && req.method === 'GET' && name.startsWith('demo-image/')) {
          const { demoFiles } = await server.ssrLoadModule('/api/_lib/service.js')
          const f = demoFiles.get(name.slice('demo-image/'.length))
          if (!f) { res.statusCode = 404; return res.end() }
          res.setHeader('Content-Type', f.mime); res.setHeader('X-Content-Type-Options', 'nosniff'); return res.end(f.bytes)
        }
        if (!/^[a-z]+$/.test(name)) return next()

        let mod
        try { mod = await server.ssrLoadModule(`/api/${name}.js`) } catch { return next() }
        const chunks = []
        for await (const c of req) chunks.push(c)
        const raw = Buffer.concat(chunks)
        req.query = Object.fromEntries(url.searchParams)
        // Same body rules as Vercel: JSON is parsed, anything else arrives as a Buffer
        try { req.body = (req.headers['content-type'] ?? '').includes('json') ? JSON.parse(raw.toString() || '{}') : raw } catch { req.body = {} }
        res.status = (code) => { res.statusCode = code; return res }
        res.json = (obj) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)) }
        await mod.default(req, res)
      })
    },
  }
}
