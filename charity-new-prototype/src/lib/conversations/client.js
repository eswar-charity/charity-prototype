// Talks to the conversation API (Vercel functions in /api). Content lives in Supabase and Mux, not in the browser.
// When VITE_REMOTE_CONVERSATIONS is not "1" the app keeps using its local demo engine, so nothing here is called.
export const remoteEnabled = () => import.meta.env?.VITE_REMOTE_CONVERSATIONS === '1'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** Content stored remotely has a uuid; seeded demo content has ids like p_12. */
export const isRemoteId = (id) => UUID.test(String(id ?? ''))

async function call(path, init) {
  let res
  try { res = await fetch(path, init) } catch { throw new Error('Could not reach the server. Check your connection and try again.') }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status })
  return data
}
const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString()

export const remote = {
  room: (eventKey, viewer) => call(`/api/conversations?${qs({ eventKey, scope: 'room', viewer })}`),
  chat: (eventKey, viewer) => call(`/api/conversations?${qs({ eventKey, scope: 'chat', viewer })}`),
  item: (id) => call(`/api/conversations?${qs({ id })}`),
  act: (body) => call('/api/conversations', json(body)),
  uploadImage: (eventKey, blob) => call(`/api/uploads?${qs({ kind: 'image', eventKey })}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob }),
  createVideoUpload: (title) => call('/api/uploads?kind=video', json({ title })),
}

/** PUT a video straight to Mux with progress (fetch cannot report upload progress, XHR can). */
export function putVideo(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`The video upload failed (${xhr.status}).`)))
    xhr.onerror = () => reject(new Error('The video upload failed. Check your connection.'))
    xhr.send(file)
  })
}

/** Map a server message to the shape the Room and chat screens already render. */
export function toItem(m, viewerId) {
  return {
    id: m.id, remote: true, phase: m.phase, text: m.text, createdAt: m.createdAt,
    authorId: m.authorId, authorName: m.authorName, host: m.host,
    mediaUrl: m.imageUrl ?? '', video: m.video ?? null,
    likes: m.likes ?? [], hidden: false, removed: false,
    flags: m.reportedByMe && viewerId ? [{ by: viewerId }] : [],
    replies: (m.replies ?? []).map((r) => toItem(r, viewerId)),
  }
}
