-- Sicnorp chat: messages sent per user per day (UTC), for the free daily
-- allowance. Above it each message costs credits (app/api/chat/sicnorp).
-- Only the server (service role) reads or writes this table.

create table if not exists chat_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  messages integer not null default 0,
  primary key (user_id, day)
);

alter table chat_usage enable row level security;

-- Add one message and return the new count for the day, in one atomic step.
create or replace function bump_chat_usage(p_user_id uuid, p_day date)
returns integer
language sql
security definer
set search_path = public
as $$
  insert into chat_usage (user_id, day, messages)
  values (p_user_id, p_day, 1)
  on conflict (user_id, day) do update set messages = chat_usage.messages + 1
  returning messages;
$$;

revoke all on function bump_chat_usage(uuid, date) from public, anon, authenticated;
