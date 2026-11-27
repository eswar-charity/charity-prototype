// POST /api/uploads?kind=image&eventKey=…   body: the photo bytes (application/octet-stream), up to 4 MB
// POST /api/uploads?kind=video              body: { title }  → a one-time Mux upload URL for the browser
import { HttpError } from './_lib/handlers.js'
import { q, respond } from './_lib/http.js'
import { getService } from './_lib/service.js'

export default function handler(req, res) {
  return respond(res, async () => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    const svc = getService()
    const kind = q(req.query?.kind)
    if (kind === 'image') {
      const bytes = Buffer.isBuffer(req.body) ? req.body : null
      return { status: 201, body: await svc.uploadImage({ eventKey: q(req.query?.eventKey), bytes }) }
    }
    if (kind === 'video') {
      const origin = req.headers.origin || `https://${req.headers.host}`
      return { status: 201, body: await svc.createVideoUpload({ title: req.body?.title, origin }) }
    }
    throw new HttpError(400, 'Upload a photo or a video.')
  })
}
