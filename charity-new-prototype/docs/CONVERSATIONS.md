# Event conversations: Supabase + Mux

The Room (posts, replies, likes) and the live chat on each event page can store their content in **Supabase** (messages, photos) and **Mux** (videos). It is off by default; the prototype then keeps its built-in demo behaviour.

```
Browser ──► /api/conversations ──► Supabase Postgres   (messages, replies, likes, reports)
        ──► /api/uploads?kind=image ──► Supabase Storage (photos, checked by their bytes, max 4 MB)
        ──► /api/uploads?kind=video ──► Mux upload URL ──► browser PUTs the video straight to Mux
```

* The **domain engine still owns the rules** (is the event live, is this person the host, is it blocked). Before every write the screen asks `authorizeContent`, which stores nothing and returns who is speaking and as what. Reports and moderation decisions also create or close the matching review item in the admin queue.
* The browser never sees the Supabase service key or the Mux token; they live only in the `api/` functions.
* Seeded demo posts and chat still appear, merged with real ones. Anything new is stored remotely.

## Try it now, no accounts

```
npm run dev:conversations-demo
```

Runs the same API inside the Vite dev server with in-memory data (lost on restart) and a stand-in for Mux: uploaded videos are discarded and every "processed" video plays one public Mux sample. Photos work for real. Demo mode is ignored on Vercel production.

## Turn on the real thing

1. **Supabase:** run `supabase/migrations/20261127000000_event_conversations.sql` (SQL editor, or `supabase db push`). It creates three tables with row level security on and no policies, so only the server can touch them, and a 4 MB images-only `conversation-media` bucket.
2. **Mux:** create an access token with Mux Video read + write. Videos upload as normal (not test) assets.
3. **Vercel** (project `charity-new-prototype`), Environment Variables:

   | Name | Where it is used |
   | --- | --- |
   | `VITE_REMOTE_CONVERSATIONS=1` | browser build: switches the screens to the API |
   | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | server only |
   | `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET` | server only |

   Redeploy after setting them (the `VITE_` value is baked in at build time).
4. For local work against the real services, put the same names in `.env.local` and run `npm run dev`.

## Known limits (prototype)

* **Identity is not verified.** The prototype's sign-in is local, so the server trusts who the browser says is speaking, and the admin role for moderation. Anyone who calls the API directly could post as someone else. Before real use, replace this with real auth (for example Supabase Auth, verifying the user's token in `api/_lib/handlers.js`).
* The server cannot see events created in the prototype (they live in the browser), so event rules are enforced by the engine on the client side only.
* Dashboards' chat counts and the "delete a user" screen only know about local content.
* The chat refreshes by polling (3 s), the Room every 4 s.
* `api/_lib/repo.supabase.js` is not covered by automated tests (the other layers are, against an in-memory database and a fake Mux).
