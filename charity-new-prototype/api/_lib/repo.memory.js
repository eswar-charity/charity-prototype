// An in-memory stand-in for the database. Used by the tests and by the local dev server when no Supabase is configured.
// Nothing here survives a restart.
export function createMemoryRepo() {
  const rows = []
  const likes = []
  const flags = []
  const byTime = (a, b) => new Date(a.created_at) - new Date(b.created_at)
  const visible = (r) => !r.hidden && !r.removed

  return {
    async insert(row) {
      const r = { id: crypto.randomUUID(), hidden: false, removed: false, created_at: new Date().toISOString(), mux_asset_id: null, mux_playback_id: null, ...row }
      rows.push(r)
      return { ...r }
    },
    async get(id) { const r = rows.find((x) => x.id === id); return r ? { ...r } : null },
    async update(id, patch) { Object.assign(rows.find((x) => x.id === id) ?? {}, patch) },
    async listPosts(eventKey, limit) { return rows.filter((r) => r.event_key === eventKey && r.kind === 'post' && visible(r)).sort(byTime).slice(-limit) },
    async listChat(eventKey, limit) { return rows.filter((r) => r.event_key === eventKey && r.kind === 'chat' && visible(r)).sort(byTime).slice(-limit) },
    async listReplies(postIds) { return rows.filter((r) => r.kind === 'reply' && postIds.includes(r.parent_id) && visible(r)).sort(byTime) },
    async listLikes(postIds) { return likes.filter((l) => postIds.includes(l.post_id)) },
    async toggleLike(postId, userId) {
      const i = likes.findIndex((l) => l.post_id === postId && l.user_id === userId)
      if (i >= 0) { likes.splice(i, 1); return false }
      likes.push({ post_id: postId, user_id: userId }); return true
    },
    async addFlag(messageId, byUser, reason) {
      if (flags.some((f) => f.message_id === messageId && f.by_user === byUser)) return false
      flags.push({ message_id: messageId, by_user: byUser, reason }); return true
    },
    async flaggedBy(userId, ids) { return new Set(flags.filter((f) => f.by_user === userId && ids.includes(f.message_id)).map((f) => f.message_id)) },
    async clearFlags(messageId) { for (let i = flags.length - 1; i >= 0; i--) if (flags[i].message_id === messageId) flags.splice(i, 1) },
  }
}

export function createMemoryStorage() {
  const files = new Map()
  return { files, async put(path, bytes, mime) { files.set(path, { bytes, mime }) } }
}
