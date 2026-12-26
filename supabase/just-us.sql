-- Run this script in the SQL editor of a dedicated Supabase project.
-- The Next.js server is the only Data API client. There are no Supabase Auth users.
begin;

create table if not exists public.just_us_moments (
  id uuid primary key default gen_random_uuid(),
  position bigint generated always as identity unique,
  author_id text not null check (author_id in ('red','blue')),
  kind text not null check (kind in ('message','photo','video','text','link')),
  text text not null default '' check (char_length(text) <= 600),
  created_at timestamptz not null default now(),
  video_url text check (char_length(video_url) <= 2048),
  mime text,
  bytes integer,
  pending boolean not null default false,
  reply text check (char_length(reply) <= 600),
  reaction text,
  check (not pending or mime is not null),
  check (
    case
      when mime is not null then
        bytes is not null and video_url is null and (
          (kind = 'photo' and mime in ('image/jpeg','image/png','image/webp') and bytes between 1 and 3145728) or
          (kind = 'video' and mime in ('video/mp4','video/webm','video/quicktime') and bytes between 1 and 10485760)
        )
      when video_url is not null then
        bytes is null and kind in ('link','video') and video_url ~ '^https?://'
      else bytes is null and kind in ('text','message') and btrim(text) <> ''
    end
  )
);
create unique index if not exists just_us_single_message on public.just_us_moments(author_id) where kind='message';
create index if not exists just_us_feed on public.just_us_moments(created_at, position) where not pending;

create table if not exists public.just_us_sessions (
  token_hash text primary key check (length(token_hash) = 64),
  heart text not null check (heart in ('red','blue')),
  expires_at timestamptz not null
);
create table if not exists public.just_us_attempts (
  heart text primary key check (heart in ('red','blue')),
  failures integer not null default 0,
  reset_at timestamptz not null default now()
);

alter table public.just_us_moments enable row level security;
alter table public.just_us_sessions enable row level security;
alter table public.just_us_attempts enable row level security;
revoke all on public.just_us_moments, public.just_us_sessions, public.just_us_attempts from public, anon, authenticated;
grant select, insert, update, delete on public.just_us_moments, public.just_us_sessions, public.just_us_attempts to service_role;
revoke all on sequence public.just_us_moments_position_seq from public, anon, authenticated;
grant usage on sequence public.just_us_moments_position_seq to service_role;

-- Serialize attempts per heart, including when several Vercel instances are serving requests.
-- Only the server compares the passcodes. The database stores a digest of each session token.
create or replace function public.just_us_login(
  p_heart text, p_ok boolean, p_token text, p_previous text
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  current_limit public.just_us_attempts%rowtype;
begin
  insert into public.just_us_attempts (heart) values (p_heart) on conflict do nothing;
  select * into current_limit from public.just_us_attempts where heart = p_heart for update;
  if current_limit.reset_at <= now() then
    current_limit.failures := 0;
    current_limit.reset_at := now() + interval '1 minute';
  end if;
  if current_limit.failures >= 6 then return 429; end if;
  if p_ok is not true then
    update public.just_us_attempts
      set failures = current_limit.failures + 1, reset_at = current_limit.reset_at
      where heart = p_heart;
    return 401;
  end if;
  update public.just_us_attempts set failures = 0, reset_at = now() where heart = p_heart;
  delete from public.just_us_sessions where expires_at <= now() or token_hash = p_previous;
  insert into public.just_us_sessions (token_hash, heart, expires_at)
    values (p_token, p_heart, now() + interval '8 hours');
  return 200;
end;
$$;
revoke all on function public.just_us_login(text,boolean,text,text) from public, anon, authenticated;
grant execute on function public.just_us_login(text,boolean,text,text) to service_role;

-- No anonymous or authenticated Storage policies are needed. Use signed URLs only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('just-us-media', 'just-us-media', false, 10485760,
  array['image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
notify pgrst, 'reload schema';
commit;
