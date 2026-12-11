-- Conversations with Sicnorp, the in-app marketing expert.
--
-- Home's box now opens a chat instead of jumping to a tool page. Each chat is
-- one row: its messages (text plus the cards Sicnorp showed, e.g. a plan, the
-- frames, the finished video) live in `messages` as JSON, so reopening a chat
-- from the sidebar shows it exactly as it was.
--
-- Media is never stored here: cards keep public URLs (Supabase storage) and the
-- library row id, so the jsonb stays small.

create table if not exists user_conversations (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  title       text not null default 'New chat',
  kind        text,                       -- ad | img | copy | spy | plan | chat
  product     text,                       -- product the chat is about, for the header chip
  messages    jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists user_conversations_user_updated
  on user_conversations (user_id, updated_at desc);

alter table user_conversations enable row level security;
drop policy if exists "Users read their own conversations" on user_conversations;
create policy "Users read their own conversations" on user_conversations
  for select using (auth.uid() = user_id);
-- Writes go through /api/conversations with the service role, scoped to the
-- verified user id, like the other user_* tables.
