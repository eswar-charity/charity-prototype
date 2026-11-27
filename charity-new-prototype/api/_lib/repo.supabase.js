// The real database: Supabase Postgres (tables from supabase/migrations) and Supabase Storage for photos.
// Uses the service-role key, so it must only ever run on the server.
import { createClient } from '@supabase/supabase-js'

const BUCKET = 'conversation-media'
const T = 'conversation_messages'

export function createSupabaseRepo({ url, serviceKey }) {
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data }

  const repo = {
    async insert(row) { return ok(await db.from(T).insert(row).select().single()) },
    async get(id) { return ok(await db.from(T).select('*').eq('id', id).maybeSingle()) },
    async update(id, patch) { ok(await db.from(T).update(patch).eq('id', id)) },
    // newest N, returned oldest first
    async listPosts(eventKey, limit) {
      const rows = ok(await db.from(T).select('*').eq('event_key', eventKey).eq('kind', 'post').eq('hidden', false).eq('removed', false).order('created_at', { ascending: false }).limit(limit))
      return rows.reverse()
    },
    async listChat(eventKey, limit) {
      const rows = ok(await db.from(T).select('*').eq('event_key', eventKey).eq('kind', 'chat').eq('hidden', false).eq('removed', false).order('created_at', { ascending: false }).limit(limit))
      return rows.reverse()
    },
    async listReplies(postIds) {
      if (!postIds.length) return []
      return ok(await db.from(T).select('*').in('parent_id', postIds).eq('kind', 'reply').eq('hidden', false).eq('removed', false).order('created_at', { ascending: true }))
    },
    async listLikes(postIds) {
      if (!postIds.length) return []
      return ok(await db.from('conversation_likes').select('post_id,user_id').in('post_id', postIds))
    },
    async toggleLike(postId, userId) {
      const del = ok(await db.from('conversation_likes').delete().eq('post_id', postId).eq('user_id', userId).select())
      if (del.length) return false
      const { error } = await db.from('conversation_likes').insert({ post_id: postId, user_id: userId })
      if (error && error.code !== '23505') throw new Error(error.message) // 23505: someone double-clicked, it is already liked
      return true
    },
    async addFlag(messageId, byUser, reason) {
      const { error } = await db.from('conversation_flags').insert({ message_id: messageId, by_user: byUser, reason })
      if (error?.code === '23505') return false
      if (error) throw new Error(error.message)
      return true
    },
    async flaggedBy(userId, ids) {
      if (!ids.length) return new Set()
      const rows = ok(await db.from('conversation_flags').select('message_id').eq('by_user', userId).in('message_id', ids))
      return new Set(rows.map((r) => r.message_id))
    },
    async clearFlags(messageId) { ok(await db.from('conversation_flags').delete().eq('message_id', messageId)) },
  }

  const storage = {
    async put(path, bytes, contentType) {
      const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType, upsert: false })
      if (error) throw new Error(error.message)
    },
  }
  const imageUrl = (path) => `${url.replace(/\/$/, '')}/storage/v1/object/public/${BUCKET}/${path}`
  return { repo, storage, imageUrl }
}
