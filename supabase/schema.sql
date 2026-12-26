-- Run once, on a fresh Supabase project. Do not use on an existing unrelated database.
begin;

create table public.couples (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create table public.couple_members (
  couple_id uuid not null references public.couples(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  joined_at timestamptz not null default now(),
  primary key (couple_id, user_id)
);
create table public.statuses (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('video','photo','message')),
  text text not null default '' check (char_length(text)<=600),
  media_path text unique,
  created_at timestamptz not null default now(),
  constraint media_matches_kind check (
    (kind='message' and media_path is null and btrim(text)<>'') or
    (kind in ('video','photo') and media_path is not null and
      media_path like couple_id::text || '/' || author_id::text || '/%')
  )
);
create index statuses_latest on public.statuses(couple_id,author_id,kind,created_at desc);
create table public.reactions (
  status_id uuid not null references public.statuses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  emoji text not null check (emoji in ('❤️','🥰','😂','🫂','✨')),
  created_at timestamptz not null default now(),
  primary key(status_id,user_id)
);
-- Only the administrator assigns memberships in connect.sql.
create function public.my_couple_id() returns uuid
language sql stable security definer set search_path='' as $$
  select couple_id from public.couple_members where user_id=auth.uid();
$$;
revoke all on function public.my_couple_id() from public,anon;
grant execute on function public.my_couple_id() to authenticated;

alter table public.couples enable row level security;
alter table public.couple_members enable row level security;
alter table public.statuses enable row level security;
alter table public.reactions enable row level security;

revoke all on public.couples,public.couple_members,public.statuses,public.reactions from anon,authenticated;
grant select on public.couple_members to authenticated;
grant select,insert,delete on public.statuses to authenticated;
grant select,insert,update,delete on public.reactions to authenticated;
create policy members_read on public.couple_members for select to authenticated
  using(couple_id=public.my_couple_id());
create policy statuses_read on public.statuses for select to authenticated
  using(couple_id=public.my_couple_id());
create policy statuses_create on public.statuses for insert to authenticated
  with check(couple_id=public.my_couple_id() and author_id=auth.uid());
create policy statuses_delete on public.statuses for delete to authenticated
  using(couple_id=public.my_couple_id() and author_id=auth.uid());
create policy reactions_read on public.reactions for select to authenticated
  using(exists(select 1 from public.statuses s where s.id=status_id and s.couple_id=public.my_couple_id()));
create policy reactions_insert on public.reactions for insert to authenticated
  with check(user_id=auth.uid() and exists(select 1 from public.statuses s where s.id=status_id and s.couple_id=public.my_couple_id()));
create policy reactions_update on public.reactions for update to authenticated
  using(user_id=auth.uid() and exists(select 1 from public.statuses s where s.id=status_id and s.couple_id=public.my_couple_id()))
  with check(user_id=auth.uid() and exists(select 1 from public.statuses s where s.id=status_id and s.couple_id=public.my_couple_id()));
create policy reactions_delete on public.reactions for delete to authenticated
  using(user_id=auth.uid() and exists(select 1 from public.statuses s where s.id=status_id and s.couple_id=public.my_couple_id()));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('couple-media','couple-media',false,10485760,array['image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime']);
create policy couple_media_read on storage.objects for select to authenticated
  using(bucket_id='couple-media' and (storage.foldername(name))[1]=public.my_couple_id()::text);
create policy couple_media_upload on storage.objects for insert to authenticated
  with check(bucket_id='couple-media' and (storage.foldername(name))[1]=public.my_couple_id()::text and (storage.foldername(name))[2]=auth.uid()::text and array_length(storage.foldername(name),1)=2);
create policy couple_media_delete on storage.objects for delete to authenticated
  using(bucket_id='couple-media' and (storage.foldername(name))[1]=public.my_couple_id()::text and (storage.foldername(name))[2]=auth.uid()::text);

alter publication supabase_realtime add table public.statuses,public.reactions,public.couple_members;
commit;
