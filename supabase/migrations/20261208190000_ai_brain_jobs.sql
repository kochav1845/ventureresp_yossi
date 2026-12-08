-- The site's AI requests are answered on the owner's PC instead of OpenAI (owner, 2026-12-08:
-- OpenAI ran out of credit after its keys were stolen on 12-04, and the chat, the customer
-- chat and both email readers all died with it).
--
-- An edge function writes the request (an OpenAI chat-completions body) into ai_brain_jobs
-- and waits; the PC worker (vr-devbot/brain.mjs) claims it, answers, and writes the response
-- back in OpenAI's shape. Only the service role touches these tables: RLS is on with no
-- policy, and the API roles have no grant at all.
create table if not exists public.ai_brain_jobs (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  source      text not null,
  status      text not null default 'new' check (status in ('new', 'working', 'done', 'error')),
  request     jsonb not null,
  response    jsonb,
  error       text,
  started_at  timestamptz,
  finished_at timestamptz
);
create index if not exists ai_brain_jobs_waiting on public.ai_brain_jobs (created_at) where status = 'new';
create index if not exists ai_brain_jobs_created on public.ai_brain_jobs (created_at);

create table if not exists public.ai_brain_worker (
  id        int primary key default 1 check (id = 1),
  last_seen timestamptz,
  host      text
);
insert into public.ai_brain_worker (id) values (1) on conflict do nothing;

alter table public.ai_brain_jobs   enable row level security;
alter table public.ai_brain_worker enable row level security;
revoke all on public.ai_brain_jobs, public.ai_brain_worker from anon, authenticated;

NOTIFY pgrst, 'reload schema';
