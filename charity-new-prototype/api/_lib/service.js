// Builds the conversation service from environment variables (set them in Vercel, or in .env.local for local dev).
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   the database and photo storage
//   MUX_TOKEN_ID, MUX_TOKEN_SECRET            video
//   CONVERSATIONS_DEMO=1                      local dev only: in-memory data and a stand-in for Mux, no accounts needed
import { createConversations, HttpError } from './handlers.js'
import { createDemoMux, createMux } from './mux.js'
import { createMemoryRepo } from './repo.memory.js'
import { createSupabaseRepo } from './repo.supabase.js'

// A public Mux video that stands in for "processed" uploads in demo mode.
const DEMO_PLAYBACK_ID = '2kn800SX1OMX00lw4h3nIwxb2SRbgajHMB1d02NKh71yLM'
let cached

export function getService(env = process.env) {
  if (cached) return cached
  const demo = env.CONVERSATIONS_DEMO === '1' && env.VERCEL_ENV !== 'production' // demo data must never serve the live site
  const hasDb = !!(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY)
  const hasMux = !!(env.MUX_TOKEN_ID && env.MUX_TOKEN_SECRET)
  if (!hasDb && !demo) throw new HttpError(503, 'Conversations are not set up on the server (missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY).')

  let parts
  if (hasDb) parts = createSupabaseRepo({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY })
  else {
    parts = { repo: createMemoryRepo(), storage: { put: async (p, bytes, mime) => { demoFiles.set(p, { bytes, mime }) } }, imageUrl: (p) => `/api/demo-image/${p}` }
  }
  let mux
  if (hasMux) mux = createMux({ tokenId: env.MUX_TOKEN_ID, tokenSecret: env.MUX_TOKEN_SECRET })
  else if (demo) mux = createDemoMux({ playbackId: DEMO_PLAYBACK_ID })
  else mux = { createUpload: async () => { throw new Error('Mux is not set up on the server (missing MUX_TOKEN_ID or MUX_TOKEN_SECRET)') }, getUpload: async () => { throw new Error('Mux is not set up') }, getAsset: async () => { throw new Error('Mux is not set up') } }

  cached = createConversations({ ...parts, mux })
  return cached
}
/** Demo mode only: photos kept in memory so the local dev server can show them. */
export const demoFiles = new Map()
export const resetServiceForTests = () => { cached = undefined; demoFiles.clear() }
