import { useCallback } from 'react'
import { useAct } from '../../domain/store.jsx'
import { useToast } from '../../ui/kit.jsx'
import { remote } from './client.js'

/**
 * Writes to the conversation service. Every write first asks the domain engine to authorize it, because the engine
 * owns the rules (is the event live, is this person its host) and says who is speaking. Nothing is stored locally.
 * Each method resolves to true when it worked; failures are shown as a plain-language toast.
 */
export function useConversationActions(eventKey, refresh) {
  const act = useAct()
  const toast = useToast()

  const guarded = useCallback(async (kind, build, success, key = eventKey) => {
    const auth = act('authorizeContent', { eventKey: key, kind })
    if (!auth.ok) { toast(auth.error.message, 'error'); return false }
    try {
      const out = await build(auth.data)
      await refresh?.()
      if (success) toast(success, 'ok')
      return out ?? true
    } catch (e) { toast(e.message, 'error'); return false }
  }, [act, toast, eventKey, refresh])

  const body = (action, actor, extra) => ({ action, eventKey, actor, ...extra })

  return {
    post: (kind, text, media) => guarded(kind, (a) => remote.act(body('post', a, { text, ...media })), kind === 'update' ? 'Update posted' : 'Posted to the room'),
    reply: (postId, text) => guarded('reply', (a) => remote.act(body('reply', a, { postId, text }))),
    chat: (text, media) => guarded('chat', (a) => remote.act(body('chat', a, { text, ...media }))),
    like: (postId) => guarded('like', (a) => remote.act(body('like', a, { postId }))),
    report: (kind, id, reason) => guarded('report', async (a) => {
      const r = await remote.act(body('report', a, { id, reason }))
      const e = act('recordRemoteReport', { kind, id, eventKey, reason, excerpt: r.excerpt })
      if (!e.ok) throw new Error(e.error.message)
    }),
    // admin decision; the event key is passed per call because the moderation screen spans many events
    moderate: (kind, id, decision, key) => guarded('like', async (a) => {
      await remote.act({ action: 'moderate', eventKey: key, actor: a, id, decision })
      const e = act('closeRemoteReport', { kind, id, eventKey: key, decision })
      if (!e.ok) throw new Error(e.error.message)
    }, undefined, key),
  }
}
