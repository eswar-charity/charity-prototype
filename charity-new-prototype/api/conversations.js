// GET  /api/conversations?eventKey=…&scope=room|chat&viewer=…   read the Room or the chat
// GET  /api/conversations?id=…                                  one message (admin moderation)
// POST /api/conversations  { action: post|reply|chat|like|report|moderate, eventKey, actor, … }
import { HttpError } from './_lib/handlers.js'
import { q, respond } from './_lib/http.js'
import { getService } from './_lib/service.js'

export default function handler(req, res) {
  return respond(res, async () => {
    const svc = getService()
    if (req.method === 'GET') {
      if (q(req.query?.id)) return svc.get({ id: q(req.query.id) })
      return svc.list({ eventKey: q(req.query?.eventKey), scope: q(req.query?.scope), viewer: q(req.query?.viewer) })
    }
    if (req.method === 'POST') {
      const created = await svc.act(req.body && typeof req.body === 'object' ? req.body : {})
      return { status: created.message ? 201 : 200, body: created }
    }
    throw new HttpError(405, 'Method not allowed.')
  })
}
