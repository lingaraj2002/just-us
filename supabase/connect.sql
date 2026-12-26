-- For a dedicated Just Us project only. Run in the SQL editor after creating
-- exactly two Auth accounts. Also upgrades an existing, already-paired space.
begin;
lock table public.couple_members in share row exclusive mode;
do $$
declare
  space_id uuid;
begin
  if (select count(*) from auth.users) <> 2 then
    raise exception 'Expected exactly two Auth users in this project';
  end if;

  if not exists (select from public.couple_members) then
    insert into public.couples default values returning id into space_id;
    insert into public.couple_members(couple_id, user_id, display_name)
      select space_id, id, 'Your person' from auth.users;
  elsif (select count(*) from public.couple_members) <> 2
     or (select count(distinct couple_id) from public.couple_members) <> 1 then
    raise exception 'Existing memberships do not form one pair. No changes made.';
  end if;

  -- Retire the earlier invitation flow without deleting old rows.
  if to_regprocedure('public.create_couple(text)') is not null then
    revoke execute on function public.create_couple(text),
      public.join_couple(text,text), public.rotate_invite() from public, anon, authenticated;
  end if;
end;
$$;

alter policy reactions_insert on public.reactions with check (
  user_id = auth.uid() and exists (
    select from public.statuses s where s.id = status_id
      and s.couple_id = public.my_couple_id() and s.author_id <> auth.uid()
  )
);
alter policy reactions_update on public.reactions with check (
  user_id = auth.uid() and exists (
    select from public.statuses s where s.id = status_id
      and s.couple_id = public.my_couple_id() and s.author_id <> auth.uid()
  )
);

-- Return at most six rows in one request. The caller's status and reaction
-- policies still apply. A new post of one type cannot displace any other type.
create or replace function public.latest_moments()
returns table (
  id uuid, kind text, author_id uuid, text text, media_path text,
  created_at timestamptz, reactions jsonb
)
language sql stable security invoker set search_path = '' as $$
  select s.id, s.kind, s.author_id, s.text, s.media_path, s.created_at,
    coalesce((
      select jsonb_agg(jsonb_build_object('user_id', r.user_id, 'emoji', r.emoji))
      from public.reactions r where r.status_id = s.id
    ), '[]'::jsonb)
  from (
    select distinct on (p.author_id, p.kind) p.*
    from public.statuses p
    where p.couple_id = public.my_couple_id()
    order by p.author_id, p.kind, p.created_at desc, p.id desc
  ) s;
$$;
revoke all on function public.latest_moments() from public, anon;
grant execute on function public.latest_moments() to authenticated;
commit;
