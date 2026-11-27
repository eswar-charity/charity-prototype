// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest'
import { createConversations } from './handlers.js'
import { createMemoryRepo, createMemoryStorage } from './repo.memory.js'
import { createMux } from './mux.js'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)])
const EV = 'river-cleanup'
const ana = { id: 'u_ana', name: 'Ana Reyes', host: false, phase: 'during' }
const host = { id: 'u_host', name: 'Maya (host)', host: true, phase: 'during' }
const admin = { id: 'u_admin', name: 'Admin', role: 'admin' }

let svc, mux, storage
beforeEach(() => {
  mux = { created: [], uploads: {}, assets: {}, async createUpload(o) { const id = `up${this.created.length + 1}abc`; this.created.push(o); this.uploads[id] = { status: 'waiting' }; return { id, url: `https://upload.test/${id}` } }, async getUpload(id) { return this.uploads[id] }, async getAsset(id) { return this.assets[id] ?? { status: 'preparing' } } }
  storage = createMemoryStorage()
  svc = createConversations({ repo: createMemoryRepo(), mux, storage, imageUrl: (p) => `https://img.test/${p}` })
})
const post = (extra = {}) => svc.act({ action: 'post', eventKey: EV, actor: ana, text: 'hello room', ...extra })

describe('the Room', () => {
  it('stores a post and lists it with its stage, author and host badge', async () => {
    await post()
    await svc.act({ action: 'post', eventKey: EV, actor: host, text: 'Doors open at 9' })
    const { posts } = await svc.list({ eventKey: EV, scope: 'room' })
    expect(posts.map((p) => [p.authorName, p.host, p.phase, p.text])).toEqual([['Ana Reyes', false, 'during', 'hello room'], ['Maya (host)', true, 'during', 'Doors open at 9']])
  })
  it('keeps events apart', async () => {
    await post()
    expect((await svc.list({ eventKey: 'other-event', scope: 'room' })).posts).toEqual([])
  })
  it('adds replies under their post', async () => {
    const { message } = await post()
    await svc.act({ action: 'reply', eventKey: EV, actor: host, postId: message.id, text: 'Welcome!' })
    const { posts } = await svc.list({ eventKey: EV, scope: 'room' })
    expect(posts[0].replies.map((r) => [r.authorName, r.host, r.text])).toEqual([['Maya (host)', true, 'Welcome!']])
  })
  it('refuses a reply to a post from another event or one that does not exist', async () => {
    const { message } = await post()
    await expect(svc.act({ action: 'reply', eventKey: 'other', actor: ana, postId: message.id, text: 'x' })).rejects.toMatchObject({ status: 404 })
    await expect(svc.act({ action: 'reply', eventKey: EV, actor: ana, postId: crypto.randomUUID(), text: 'x' })).rejects.toMatchObject({ status: 404 })
    await expect(svc.act({ action: 'reply', eventKey: EV, actor: ana, postId: 'not-an-id', text: 'x' })).rejects.toMatchObject({ status: 404 })
  })
  it('toggles a like per person', async () => {
    const { message } = await post()
    expect((await svc.act({ action: 'like', eventKey: EV, actor: host, postId: message.id })).liked).toBe(true)
    await svc.act({ action: 'like', eventKey: EV, actor: ana, postId: message.id })
    expect((await svc.list({ eventKey: EV, scope: 'room' })).posts[0].likes.sort()).toEqual(['u_ana', 'u_host'])
    expect((await svc.act({ action: 'like', eventKey: EV, actor: host, postId: message.id })).liked).toBe(false)
    expect((await svc.list({ eventKey: EV, scope: 'room' })).posts[0].likes).toEqual(['u_ana'])
  })
})

describe('the live chat', () => {
  it('stores and lists chat separately from the Room', async () => {
    await svc.act({ action: 'chat', eventKey: EV, actor: ana, text: 'on my way' })
    expect((await svc.list({ eventKey: EV, scope: 'chat' })).messages.map((m) => m.text)).toEqual(['on my way'])
    expect((await svc.list({ eventKey: EV, scope: 'room' })).posts).toEqual([])
  })
})

describe('input rules', () => {
  it('needs a signed-in actor', async () => {
    await expect(svc.act({ action: 'chat', eventKey: EV, actor: {}, text: 'hi' })).rejects.toMatchObject({ status: 401 })
    await expect(svc.act({ action: 'chat', eventKey: EV, text: 'hi' })).rejects.toMatchObject({ status: 401 })
  })
  it('needs content and caps length', async () => {
    await expect(post({ text: '   ' })).rejects.toMatchObject({ status: 400 })
    await expect(post({ text: 'x'.repeat(2001) })).rejects.toMatchObject({ status: 400 })
    await expect(post({ text: 'x'.repeat(2000) })).resolves.toBeTruthy()
  })
  it('rejects a bad event key and an unknown action', async () => {
    await expect(svc.act({ action: 'chat', eventKey: '../x', actor: ana, text: 'hi' })).rejects.toMatchObject({ status: 400 })
    await expect(svc.act({ action: 'nope', eventKey: EV, actor: ana })).rejects.toMatchObject({ status: 400 })
  })
  it('never lets the browser pick whether content is hidden or removed', async () => {
    const { message } = await post({ hidden: true, removed: true })
    expect(message.hidden).toBe(false)
  })
})

describe('photos (Supabase Storage)', () => {
  it('stores a real image and attaches it to a post', async () => {
    const up = await svc.uploadImage({ eventKey: EV, bytes: PNG })
    expect(up.path).toMatch(new RegExp(`^${EV}/[0-9a-f-]{36}\\.png$`))
    expect(storage.files.get(up.path).mime).toBe('image/png')
    const { message } = await post({ text: '', imagePath: up.path })
    expect(message.imageUrl).toBe(`https://img.test/${up.path}`)
  })
  it('refuses files that only pretend to be images, empty files and big files', async () => {
    await expect(svc.uploadImage({ eventKey: EV, bytes: Buffer.from('<script>1</script>') })).rejects.toMatchObject({ status: 415 })
    await expect(svc.uploadImage({ eventKey: EV, bytes: Buffer.alloc(0) })).rejects.toMatchObject({ status: 400 })
    await expect(svc.uploadImage({ eventKey: EV, bytes: Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024)]) })).rejects.toMatchObject({ status: 413 })
  })
  it('refuses a photo path that was not issued for this event', async () => {
    const id = crypto.randomUUID()
    await expect(post({ imagePath: `../../etc/${id}.png` })).rejects.toMatchObject({ status: 400 })
    await expect(post({ imagePath: `other-event/${id}.png` })).rejects.toMatchObject({ status: 400 })
  })
})

describe('videos (Mux)', () => {
  it('creates an upload, saves the post as processing, then flips to ready once Mux is done', async () => {
    const up = await svc.createVideoUpload({ title: 'clip.mp4', origin: 'https://site.test' })
    expect(up.url).toMatch(/^https:\/\/upload\.test\//)
    expect(mux.created[0]).toEqual({ title: 'clip.mp4', origin: 'https://site.test' })
    const { message } = await svc.act({ action: 'chat', eventKey: EV, actor: ana, text: '', videoUploadId: up.id })
    expect(message.video).toEqual({ status: 'processing', playbackId: null })

    mux.uploads[up.id] = { status: 'asset_created', asset_id: 'asset1' }
    mux.assets.asset1 = { status: 'preparing' }
    expect((await svc.list({ eventKey: EV, scope: 'chat' })).messages[0].video.status).toBe('processing')

    mux.assets.asset1 = { status: 'ready', playback_ids: [{ id: 'PLAY123' }] }
    expect((await svc.list({ eventKey: EV, scope: 'chat' })).messages[0].video).toEqual({ status: 'ready', playbackId: 'PLAY123' })
  })
  it('works for Room posts too, and shows a failure when Mux reports one', async () => {
    const up = await svc.createVideoUpload({ title: 't' })
    await post({ text: 'watch this', videoUploadId: up.id })
    mux.uploads[up.id] = { status: 'errored' }
    expect((await svc.list({ eventKey: EV, scope: 'room' })).posts[0].video.status).toBe('errored')
  })
  it('stays "processing" when Mux is unreachable, and reports a clear error when it refuses an upload', async () => {
    const up = await svc.createVideoUpload({ title: 't' })
    await post({ text: '', videoUploadId: up.id })
    mux.getUpload = async () => { throw new Error('Mux is down') }
    expect((await svc.list({ eventKey: EV, scope: 'room' })).posts[0].video.status).toBe('processing')
    mux.createUpload = async () => { throw new Error('Unauthorized request') }
    await expect(svc.createVideoUpload({ title: 't' })).rejects.toMatchObject({ status: 502, message: expect.stringContaining('Unauthorized request') })
  })
  it('rejects a malformed upload id', async () => {
    await expect(post({ videoUploadId: 'a b' })).rejects.toMatchObject({ status: 400 })
  })
})

describe('reports and moderation', () => {
  it('records a report once per person and flags it for that person only', async () => {
    const { message } = await post()
    const report = (actor) => svc.act({ action: 'report', eventKey: EV, actor, id: message.id, reason: 'spam' })
    expect((await report(host)).flagged).toBe(true)
    await expect(report(host)).rejects.toMatchObject({ status: 409 })
    expect((await svc.list({ eventKey: EV, scope: 'room', viewer: 'u_host' })).posts[0].reportedByMe).toBe(true)
    expect((await svc.list({ eventKey: EV, scope: 'room', viewer: 'u_ana' })).posts[0].reportedByMe).toBe(false)
    await expect(svc.act({ action: 'report', eventKey: EV, actor: ana, id: message.id, reason: ' ' })).rejects.toMatchObject({ status: 422 })
  })
  it('lets only an admin hide or remove, and hidden content leaves the public list', async () => {
    const { message } = await post()
    await expect(svc.act({ action: 'moderate', eventKey: EV, actor: host, id: message.id, decision: 'hide' })).rejects.toMatchObject({ status: 403 })
    await svc.act({ action: 'moderate', eventKey: EV, actor: admin, id: message.id, decision: 'hide' })
    expect((await svc.list({ eventKey: EV, scope: 'room' })).posts).toEqual([])
    expect((await svc.get({ id: message.id })).item.hidden).toBe(true) // admins can still see it
    await svc.act({ action: 'moderate', eventKey: EV, actor: admin, id: message.id, decision: 'remove' })
    expect((await svc.get({ id: message.id })).item.removed).toBe(true)
    await expect(svc.act({ action: 'moderate', eventKey: EV, actor: admin, id: message.id, decision: 'shrug' })).rejects.toMatchObject({ status: 422 })
  })
  it('dismissing clears the reports so they can be filed again', async () => {
    const { message } = await post()
    await svc.act({ action: 'report', eventKey: EV, actor: host, id: message.id, reason: 'spam' })
    await svc.act({ action: 'moderate', eventKey: EV, actor: admin, id: message.id, decision: 'dismiss' })
    await expect(svc.act({ action: 'report', eventKey: EV, actor: host, id: message.id, reason: 'again' })).resolves.toMatchObject({ flagged: true })
  })
})

describe('Mux client request shape', () => {
  it('sends Basic auth, a public playback policy and no test flag (test assets are watermarked and cut to 10 s)', async () => {
    const calls = []
    const m = createMux({ tokenId: 'id', tokenSecret: 'secret', fetchImpl: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ data: { id: 'u1', url: 'https://x' } }) } } })
    await m.createUpload({ title: 'T', origin: 'https://site.test' })
    const body = JSON.parse(calls[0].init.body)
    expect(calls[0].url).toBe('https://api.mux.com/video/v1/uploads')
    expect(calls[0].init.headers.Authorization).toBe('Basic ' + Buffer.from('id:secret').toString('base64'))
    expect(body.cors_origin).toBe('https://site.test')
    expect(body.new_asset_settings.playback_policies).toEqual(['public'])
    expect(body.new_asset_settings.test).toBeUndefined()
  })
})
