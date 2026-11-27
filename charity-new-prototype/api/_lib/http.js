import { HttpError } from './handlers.js'

/** Runs a handler and turns thrown errors into JSON responses. Nothing here is ever cached. */
export async function respond(res, fn) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const out = await fn()
    res.status(out?.status ?? 200).json(out?.body ?? out)
  } catch (e) {
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message })
    console.error('conversations api error:', e)
    res.status(500).json({ error: 'Something went wrong on the server.' })
  }
}
export const q = (v) => (Array.isArray(v) ? v[0] : v)
