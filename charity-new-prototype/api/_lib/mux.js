// A thin client for the parts of the Mux Video API this app uses. The token lives only here, on the server.
//   POST   /video/v1/uploads       create a direct upload (the browser then PUTs the file to the returned URL)
//   GET    /video/v1/uploads/:id   poll until the upload has become an asset
//   GET    /video/v1/assets/:id    read the asset: status and playback id
export function createMux({ tokenId, tokenSecret, fetchImpl = fetch } = {}) {
  if (!tokenId || !tokenSecret) throw new Error('MUX_TOKEN_ID and MUX_TOKEN_SECRET are required (see .env.example), or start with MUX_MODE=demo.')
  const auth = 'Basic ' + Buffer.from(`${tokenId}:${tokenSecret}`).toString('base64')

  async function call(path, init = {}) {
    const res = await fetchImpl(`https://api.mux.com${path}`, { ...init, headers: { Authorization: auth, 'Content-Type': 'application/json' } })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      const err = new Error(body?.error?.messages?.join(', ') || `Mux returned ${res.status}`)
      err.status = res.status
      throw err
    }
    return body.data
  }

  return {
    /** `origin` must match the page that will upload (Mux enforces CORS on the upload URL). */
    createUpload: ({ title, origin }) =>
      call('/video/v1/uploads', {
        method: 'POST',
        body: JSON.stringify({
          cors_origin: origin,
          // No "test" flag: test assets are watermarked and cut to 10 seconds.
          new_asset_settings: { playback_policies: ['public'], video_quality: 'basic', meta: { title } },
        }),
      }),
    getUpload: (id) => call(`/video/v1/uploads/${encodeURIComponent(id)}`),
    getAsset: (id) => call(`/video/v1/assets/${encodeURIComponent(id)}`),
  }
}

/**
 * Demo mode (MUX_MODE=demo): no account needed. Uploads are accepted and discarded by this server, and every
 * "processed" video plays one existing public Mux video. It exists so the whole chat can be tried before you have a token.
 */
export function createDemoMux({ playbackId }) {
  let n = 0
  return {
    createUpload: async ({ origin }) => ({ id: `demo-${++n}`, url: `${origin ?? ''}/api/demo-upload/demo-${n}`, status: 'waiting' }),
    getUpload: async () => ({ status: 'asset_created', asset_id: 'demo-asset' }),
    getAsset: async () => ({ status: 'ready', playback_ids: [{ id: playbackId }] }),
  }
}
