// The conversation service: validates requests, applies the rules, and talks to a repo (database), Mux and image storage.
// It knows nothing about HTTP or Supabase, so tests run it against an in-memory repo and a fake Mux.
//
// Identity is passed in by the prototype ("actor") because the prototype has no real accounts yet. The event rules
// (is the event live, is this person its host) are checked by the app's domain engine before it calls here.

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
const bad = (m) => new HttpError(400, m)

const IMAGE_TYPES = [
  { ext: 'png', mime: 'image/png', test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'gif', mime: 'image/gif', test: (b) => b.subarray(0, 4).toString() === 'GIF8' },
  { ext: 'webp', mime: 'image/webp', test: (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' },
]
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024
const LIMITS = { post: 2000, reply: 1000, chat: 1000 }
const EVENT_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/
const IMAGE_PATH = /^([A-Za-z0-9][A-Za-z0-9_-]{0,79})\/[0-9a-f-]{36}\.(png|jpg|gif|webp)$/
const UPLOAD_ID = /^[A-Za-z0-9_-]{4,120}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const PHASES = ['before', 'during', 'after']

const eventKeyOf = (v) => { const k = String(v ?? ''); if (!EVENT_KEY.test(k)) throw bad('That event is not valid.'); return k }
const idOf = (v) => { const k = String(v ?? ''); if (!UUID.test(k)) throw new HttpError(404, 'That message does not exist.'); return k }
// eslint-disable-next-line no-control-regex
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max)

function actorOf(raw) {
  const id = clean(raw?.id, 80), name = clean(raw?.name, 60)
  if (!id || !name) throw new HttpError(401, 'Sign in to continue.')
  return { id, name, host: raw?.host === true, phase: PHASES.includes(raw?.phase) ? raw.phase : null, role: raw?.role === 'admin' ? 'admin' : 'user' }
}

export function createConversations({ repo, mux, storage, imageUrl }) {
  const present = (m) => ({
    id: m.id, kind: m.kind, eventKey: m.event_key, phase: m.phase, createdAt: m.created_at,
    authorId: m.author_id, authorName: m.author_name, host: m.host, text: m.body,
    imageUrl: m.image_path ? imageUrl(m.image_path) : null,
    video: m.mux_status ? { status: m.mux_status, playbackId: m.mux_playback_id ?? null } : null,
    hidden: m.hidden, removed: m.removed,
  })

  /** A video message is saved before Mux finishes encoding. Each read checks on up to five that are still processing. */
  async function settleVideos(rows) {
    for (const m of rows.filter((x) => x.mux_status === 'processing').slice(0, 5)) {
      try {
        const up = await mux.getUpload(m.mux_upload_id)
        let patch = null
        if (['errored', 'cancelled', 'timed_out'].includes(up.status)) patch = { mux_status: 'errored' }
        else if (up.asset_id) {
          const asset = await mux.getAsset(up.asset_id)
          if (asset.status === 'ready' && asset.playback_ids?.[0]?.id) patch = { mux_status: 'ready', mux_asset_id: up.asset_id, mux_playback_id: asset.playback_ids[0].id }
          else if (asset.status === 'errored') patch = { mux_status: 'errored' }
        }
        if (patch) { await repo.update(m.id, patch); Object.assign(m, patch) }
      } catch { /* Mux hiccup: stay "processing" and look again next time */ }
    }
  }

  return {
    /** GET ?scope=room|chat — the Room's posts (with replies, likes) or the latest chat messages. */
    async list({ eventKey, scope, viewer }) {
      const key = eventKeyOf(eventKey)
      const me = clean(viewer, 80)
      if (scope === 'chat') {
        const rows = await repo.listChat(key, 100)
        await settleVideos(rows)
        const mine = me ? await repo.flaggedBy(me, rows.map((r) => r.id)) : new Set()
        return { messages: rows.map((r) => ({ ...present(r), reportedByMe: mine.has(r.id) })) }
      }
      if (scope !== 'room') throw bad('Ask for the room or the chat.')
      const posts = await repo.listPosts(key, 200)
      const ids = posts.map((p) => p.id)
      const [replies, likes] = await Promise.all([repo.listReplies(ids), repo.listLikes(ids)])
      await settleVideos(posts)
      const mine = me ? await repo.flaggedBy(me, [...ids, ...replies.map((r) => r.id)]) : new Set()
      return {
        posts: posts.map((p) => ({
          ...present(p),
          likes: likes.filter((l) => l.post_id === p.id).map((l) => l.user_id),
          reportedByMe: mine.has(p.id),
          replies: replies.filter((r) => r.parent_id === p.id).map((r) => ({ ...present(r), reportedByMe: mine.has(r.id) })),
        })),
      }
    },

    /** One item by id, for the admin moderation screen (includes hidden content). */
    async get({ id }) {
      const m = await repo.get(idOf(id))
      if (!m) throw new HttpError(404, 'That message does not exist.')
      return { item: present(m) }
    },

    async act(body) {
      const action = String(body?.action ?? '')
      const actor = actorOf(body?.actor)
      const eventKey = eventKeyOf(body?.eventKey)
      const media = (kind) => {
        const out = { image_path: null, mux_upload_id: null, mux_status: null }
        if (body.imagePath) {
          const m = IMAGE_PATH.exec(String(body.imagePath))
          if (!m || m[1] !== eventKey) throw bad('That photo is not valid. Upload it again.')
          out.image_path = String(body.imagePath)
        }
        if (body.videoUploadId) {
          if (!UPLOAD_ID.test(String(body.videoUploadId))) throw bad('That video is not valid.')
          out.mux_upload_id = String(body.videoUploadId); out.mux_status = 'processing'
        }
        return out
      }
      const base = (kind, text, parentId = null) => ({
        event_key: eventKey, kind, parent_id: parentId, phase: kind === 'post' ? actor.phase : null,
        author_id: actor.id, author_name: actor.name, host: actor.host, body: text,
      })

      if (action === 'post' || action === 'chat') {
        const text = clean(body.text, LIMITS[action] + 1)
        if (text.length > LIMITS[action]) throw bad(`Messages can be up to ${LIMITS[action].toLocaleString('en-US')} characters.`)
        const m = media(action)
        if (!text && !m.image_path && !m.mux_upload_id) throw bad('Write something or attach a photo or video first.')
        if (action === 'post' && !actor.phase) throw bad('Missing event stage.')
        return { message: present(await repo.insert({ ...base(action, text), ...m })) }
      }

      if (action === 'reply') {
        const text = clean(body.text, LIMITS.reply + 1)
        if (!text) throw bad('Write a reply first.')
        if (text.length > LIMITS.reply) throw bad(`Replies can be up to ${LIMITS.reply.toLocaleString('en-US')} characters.`)
        const parent = await repo.get(idOf(body.postId))
        if (!parent || parent.kind !== 'post' || parent.event_key !== eventKey || parent.removed) throw new HttpError(404, 'That post does not exist.')
        return { message: present(await repo.insert({ ...base('reply', text, parent.id), image_path: null, mux_upload_id: null, mux_status: null })) }
      }

      if (action === 'like') {
        const post = await repo.get(idOf(body.postId))
        if (!post || post.kind !== 'post' || post.event_key !== eventKey) throw new HttpError(404, 'That post does not exist.')
        return { liked: await repo.toggleLike(post.id, actor.id) }
      }

      if (action === 'report') {
        const reason = clean(body.reason, 501)
        if (!reason) throw new HttpError(422, 'Tell us what is wrong.')
        if (reason.length > 500) throw new HttpError(422, 'Keep the reason under 500 characters.')
        const m = await repo.get(idOf(body.id))
        if (!m || m.event_key !== eventKey || m.removed) throw new HttpError(404, 'That message does not exist.')
        if (!(await repo.addFlag(m.id, actor.id, reason))) throw new HttpError(409, 'You already reported this.')
        return { flagged: true, excerpt: m.body.slice(0, 120) }
      }

      if (action === 'moderate') {
        if (actor.role !== 'admin') throw new HttpError(403, 'You do not have access to that.')
        const m = await repo.get(idOf(body.id))
        if (!m || m.event_key !== eventKey) throw new HttpError(404, 'That message does not exist.')
        const decision = String(body.decision ?? '')
        if (decision === 'hide') await repo.update(m.id, { hidden: true })
        else if (decision === 'remove') await repo.update(m.id, { hidden: true, removed: true })
        else if (decision === 'dismiss') await repo.clearFlags(m.id)
        else throw new HttpError(422, 'Choose hide, remove or dismiss.')
        return { ok: true }
      }

      throw bad('Unknown action.')
    },

    /** Photos go through the server so the file's own bytes are checked, not just its name. */
    async uploadImage({ eventKey, bytes }) {
      const key = eventKeyOf(eventKey)
      if (!bytes?.length) throw bad('Choose a photo to upload.')
      if (bytes.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'Photos can be up to 4 MB.')
      const kind = IMAGE_TYPES.find((t) => t.test(bytes))
      if (!kind) throw new HttpError(415, 'Photos must be PNG, JPEG, GIF or WebP.')
      const path = `${key}/${crypto.randomUUID()}.${kind.ext}`
      await storage.put(path, bytes, kind.mime)
      return { path, url: imageUrl(path) }
    },

    async createVideoUpload({ title, origin }) {
      try {
        const up = await mux.createUpload({ title: clean(title, 120) || 'Event video', origin })
        return { id: up.id, url: up.url }
      } catch (e) {
        throw new HttpError(502, `Mux could not start the upload: ${e.message}`)
      }
    },
  }
}
