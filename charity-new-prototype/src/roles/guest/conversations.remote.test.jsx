// The Room and chat with VITE_REMOTE_CONVERSATIONS=1: content goes to the conversation API (Supabase + Mux),
// not into the local demo engine. fetch is wired straight to the real service, running on an in-memory database.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderApp, makeEngine, EMAILS } from '../../test-utils.jsx'
import { createConversations } from '../../../api/_lib/handlers.js'
import { createMemoryRepo, createMemoryStorage } from '../../../api/_lib/repo.memory.js'

vi.mock('../../lib/conversations/client.js', async (orig) => ({ ...(await orig()), putVideo: vi.fn(async () => {}) }))
vi.mock('@mux/mux-player-react', () => ({ default: (p) => <div data-testid="mux-player" data-playback={p.playbackId} /> }))

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)])
const S = (engine) => engine.getState()
let api

const readBytes = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(Buffer.from(r.result)); r.readAsArrayBuffer(blob) })

function installFakeApi() {
  const storage = createMemoryStorage()
  const mux = { uploads: {}, assets: {}, n: 0, async createUpload() { const id = `up${++this.n}abcd`; this.uploads[id] = { status: 'waiting' }; return { id, url: `https://upload.test/${id}` } }, async getUpload(id) { return this.uploads[id] }, async getAsset(id) { return this.assets[id] ?? { status: 'preparing' } } }
  const svc = createConversations({ repo: createMemoryRepo(), mux, storage, imageUrl: (p) => `https://img.test/${p}` })
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body })
  vi.stubGlobal('fetch', async (input, init = {}) => {
    const url = new URL(String(input), 'http://localhost')
    const q = Object.fromEntries(url.searchParams)
    try {
      if (url.pathname === '/api/conversations' && (init.method ?? 'GET') === 'GET') return reply(200, q.id ? await svc.get(q) : await svc.list({ eventKey: q.eventKey, scope: q.scope, viewer: q.viewer }))
      if (url.pathname === '/api/conversations') return reply(201, await svc.act(JSON.parse(init.body)))
      if (url.pathname === '/api/uploads' && q.kind === 'image') return reply(201, await svc.uploadImage({ eventKey: q.eventKey, bytes: await readBytes(init.body) }))
      if (url.pathname === '/api/uploads' && q.kind === 'video') return reply(201, await svc.createVideoUpload({ title: JSON.parse(init.body).title, origin: 'http://localhost' }))
    } catch (e) { return reply(e.status ?? 500, { error: e.message }) }
    return reply(404, { error: 'not found' })
  })
  return { svc, mux, storage }
}

const guest = (name = 'Gia Guest') => {
  const engine = makeEngine()
  engine.dispatch('gateIdentify', { email: 'gia@example.com', name })
  return engine
}
const chatRegion = () => screen.getByRole('region', { name: 'Chat' })

beforeEach(() => {
  vi.stubEnv('VITE_REMOTE_CONVERSATIONS', '1')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  api = installFakeApi()
})
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('event conversations on Supabase + Mux', () => {
  it('stores a Room post on the server, not in the demo engine, and shows it', async () => {
    const user = userEvent.setup()
    const engine = guest()
    renderApp('/events/neon-night', { engine })
    await user.click(screen.getByRole('tab', { name: /The room/ }))
    await user.type(screen.getByLabelText('Share with the room'), 'See you at the park!')
    await user.click(screen.getByRole('button', { name: 'Post' }))
    expect(await screen.findByText('See you at the park!')).toBeInTheDocument()
    expect(S(engine).posts.some((p) => p.text === 'See you at the park!')).toBe(false)
    const { posts } = await api.svc.list({ eventKey: 'neon-night', scope: 'room' })
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({ text: 'See you at the park!', authorName: 'Gia Guest', host: false })
  })

  it('shows the Host badge for the organizer, and replies and likes are stored remotely', async () => {
    const user = userEvent.setup()
    const { engine } = renderApp('/events/neon-night', { as: EMAILS.mike })
    await user.click(screen.getByRole('tab', { name: /The room/ }))
    await user.type(screen.getByLabelText('Post an update as host'), 'Doors at 7')
    await user.click(screen.getByRole('button', { name: 'Post update' }))
    const text = await screen.findByText('Doors at 7')
    const item = within(text.closest('li.room__item'))
    expect(item.getAllByText('Host').length).toBeGreaterThan(0)

    await user.click(item.getByRole('button', { name: /^Like post by/ }))
    await waitFor(() => expect(item.getByRole('button', { name: /^Like post by/ })).toHaveAttribute('aria-pressed', 'true'))
    await user.click(item.getByRole('button', { name: /^Reply to post by/ }))
    await user.type(item.getByLabelText(/^Your reply to/), 'See you there{enter}')
    expect(await item.findByText('See you there')).toBeInTheDocument()

    const { posts } = await api.svc.list({ eventKey: 'neon-night', scope: 'room' })
    expect(posts[0]).toMatchObject({ host: true, likes: [S(engine).session.userId] })
    expect(posts[0].replies.map((r) => r.text)).toEqual(['See you there'])
  })

  it('sends chat to the server', async () => {
    const user = userEvent.setup()
    const engine = guest()
    renderApp('/events/neon-night', { engine })
    await user.type(within(chatRegion()).getByLabelText('Message'), 'Hello everyone')
    await user.click(within(chatRegion()).getByRole('button', { name: 'Send message' }))
    expect(await within(chatRegion()).findByText('Hello everyone')).toBeInTheDocument()
    expect(S(engine).chat['neon-night'].some((m) => m.text === 'Hello everyone')).toBe(false)
    expect((await api.svc.list({ eventKey: 'neon-night', scope: 'chat' })).messages.map((m) => m.text)).toEqual(['Hello everyone'])
  })

  it('still enforces the event rules: a blocked event refuses new posts before anything is sent', async () => {
    const user = userEvent.setup()
    const engine = guest()
    engine.dispatch('signOut')
    engine.dispatch('signIn', { email: EMAILS.admin, password: 'Passw0rd!' })
    engine.dispatch('blockEvent', { key: 'neon-night', reason: 'test' })
    engine.dispatch('signOut')
    engine.dispatch('gateIdentify', { email: 'gia@example.com', name: 'Gia Guest' })
    renderApp('/events/neon-night', { engine })
    expect(screen.queryByLabelText('Message')).not.toBeInTheDocument() // chat is read-only
    const { messages } = await api.svc.list({ eventKey: 'neon-night', scope: 'chat' })
    expect(messages).toEqual([])
    void user
  })

  it('uploads a video to Mux, shows "being prepared", then plays it once Mux is ready', async () => {
    const user = userEvent.setup()
    renderApp('/events/neon-night', { engine: guest() })
    const file = new File([new Uint8Array(16)], 'clip.mp4', { type: 'video/mp4' })
    await user.upload(chatRegion().querySelector('input[type=file]'), file)
    expect(within(chatRegion()).getByText(/stored with Mux/)).toBeInTheDocument()
    await user.click(within(chatRegion()).getByRole('button', { name: 'Send message' }))
    expect(await within(chatRegion()).findByText(/being prepared/)).toBeInTheDocument()

    const [m] = (await api.svc.list({ eventKey: 'neon-night', scope: 'chat' })).messages
    expect(m.video.status).toBe('processing')
    const id = Object.keys(api.mux.uploads)[0]
    api.mux.uploads[id] = { status: 'asset_created', asset_id: 'asset1' }
    api.mux.assets.asset1 = { status: 'ready', playback_ids: [{ id: 'PLAY123' }] }
    const player = await within(chatRegion()).findByTestId('mux-player', {}, { timeout: 8000 }) // the chat re-reads every 3 s
    expect(player).toHaveAttribute('data-playback', 'PLAY123')
  })

  it('uploads a photo to storage and shows it', async () => {
    const user = userEvent.setup()
    renderApp('/events/neon-night', { engine: guest() })
    await user.upload(chatRegion().querySelector('input[type=file]'), new File([PNG], 'pic.png', { type: 'image/png' }))
    await user.click(within(chatRegion()).getByRole('button', { name: 'Send message' }))
    const img = await within(chatRegion()).findByRole('img', { name: /Photo shared by Gia Guest/ })
    expect(img.getAttribute('src')).toMatch(/^https:\/\/img\.test\/neon-night\/[0-9a-f-]{36}\.png$/)
    expect(api.storage.files.size).toBe(1)
  })

  it('a report on stored content reaches the admin queue, and the admin can hide it', async () => {
    const user = userEvent.setup()
    const engine = guest()
    const { svc } = api
    await svc.act({ action: 'chat', eventKey: 'neon-night', actor: { id: 'v_Troll', name: 'Troll' }, text: 'buy my stuff' })
    renderApp('/events/neon-night', { engine })
    await user.click(await within(chatRegion()).findByRole('button', { name: /^Report message from Troll/ }))
    await user.type(await screen.findByLabelText('What is wrong?'), 'Spam')
    await user.click(screen.getByRole('button', { name: 'Send report' }))
    await waitFor(() => expect(S(engine).reviewItems.some((r) => r.type === 'Content report' && r.entityRef.startsWith('chat:'))).toBe(true))
    expect(await within(chatRegion()).findByRole('button', { name: /You reported the message from Troll/ })).toBeDisabled()

    // the admin hides it through the same engine + service
    engine.dispatch('signOut'); engine.dispatch('signIn', { email: EMAILS.admin, password: 'Passw0rd!' })
    const ref = S(engine).reviewItems.find((r) => r.type === 'Content report').entityRef
    const [, id] = ref.split(':')
    const auth = engine.dispatch('authorizeContent', { eventKey: 'neon-night', kind: 'like' }).data
    await svc.act({ action: 'moderate', eventKey: 'neon-night', actor: auth, id, decision: 'hide' })
    expect((await svc.list({ eventKey: 'neon-night', scope: 'chat' })).messages).toEqual([])
  })
})
