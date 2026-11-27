-- Event conversations: the Room (posts, replies, likes) and the live chat.
-- Only the Charity Hub server (service role) touches these tables. Row level security is on with no policies,
-- so the public anon key can read and write nothing.

create table if not exists public.conversation_messages (
  id            uuid primary key default gen_random_uuid(),
  event_key     text not null check (char_length(event_key) between 1 and 80),
  kind          text not null check (kind in ('post', 'reply', 'chat')),
  parent_id     uuid references public.conversation_messages (id) on delete cascade,
  phase         text check (phase in ('before', 'during', 'after')),
  author_id     text not null,
  author_name   text not null,
  host          boolean not null default false,
  body          text not null default '' check (char_length(body) <= 2000),
  image_path    text,                 -- object path in the conversation-media storage bucket
  mux_upload_id text,                 -- video: Mux direct upload id
  mux_asset_id  text,
  mux_playback_id text,
  mux_status    text check (mux_status in ('processing', 'ready', 'errored')),
  hidden        boolean not null default false,
  removed       boolean not null default false,
  created_at    timestamptz not null default now(),
  constraint reply_has_parent check ((kind = 'reply') = (parent_id is not null)),
  constraint has_content check (body <> '' or image_path is not null or mux_upload_id is not null)
);
create index if not exists conversation_messages_feed on public.conversation_messages (event_key, kind, created_at desc);
create index if not exists conversation_messages_parent on public.conversation_messages (parent_id);
create index if not exists conversation_messages_video on public.conversation_messages (mux_status) where mux_status = 'processing';

create table if not exists public.conversation_likes (
  post_id    uuid not null references public.conversation_messages (id) on delete cascade,
  user_id    text not null,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists public.conversation_flags (
  id         uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.conversation_messages (id) on delete cascade,
  by_user    text not null,
  reason     text not null check (char_length(reason) between 1 and 500),
  created_at timestamptz not null default now(),
  unique (message_id, by_user)
);

alter table public.conversation_messages enable row level security;
alter table public.conversation_likes    enable row level security;
alter table public.conversation_flags    enable row level security;
revoke all on public.conversation_messages, public.conversation_likes, public.conversation_flags from anon, authenticated;

-- Photos are public to read (they appear on public event pages) and capped at 4 MB, images only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('conversation-media', 'conversation-media', true, 4194304, array['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
on conflict (id) do nothing;
