-- ============================================================================
-- Spaar-dashboard — databaseschema voor Supabase (PostgreSQL)
--
-- Uitvoeren in Supabase → SQL Editor → New query → plakken → Run.
-- Het script kan veilig opnieuw worden uitgevoerd.
--
-- Opzet:
--   members  wie toegang heeft (e-mailadres + naam)
--   events   logboek met alle wijzigingen; de app berekent de stand hieruit.
--            Alleen toevoegen: bijwerken of verwijderen kan niet (audit trail).
-- Toegang: Row Level Security. Alleen ingelogde gebruikers die in `members`
-- staan kunnen het logboek lezen en aanvullen. Anonieme bezoekers zien niets.
-- ============================================================================

create table if not exists public.members (
  email text primary key check (email = lower(email)),
  name  text not null
);

create table if not exists public.events (
  seq        bigint generated always as identity unique,
  id         text primary key,
  type       text not null,
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  created_by text not null default lower(coalesce(auth.jwt() ->> 'email', 'onbekend'))
);

create index if not exists events_seq_idx on public.events (seq);

-- Is de ingelogde gebruiker lid? (security definer: leest members ook als RLS dat zou afschermen)
create or replace function public.is_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.members m
    where m.email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

revoke all on function public.is_member() from public, anon;
grant execute on function public.is_member() to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.members enable row level security;
alter table public.events  enable row level security;

drop policy if exists "leden lezen leden" on public.members;
create policy "leden lezen leden" on public.members
  for select to authenticated
  using (public.is_member());

drop policy if exists "leden lezen logboek" on public.events;
create policy "leden lezen logboek" on public.events
  for select to authenticated
  using (public.is_member());

drop policy if exists "leden vullen logboek aan" on public.events;
create policy "leden vullen logboek aan" on public.events
  for insert to authenticated
  with check (public.is_member() and created_by = lower(auth.jwt() ->> 'email'));

-- Geen update- of delete-policies: het logboek kan alleen worden aangevuld.

-- ---------------------------------------------------------------------------
-- Rechten (least privilege)
-- ---------------------------------------------------------------------------
revoke all on public.events, public.members from anon;
revoke update, delete, truncate on public.events from authenticated;
revoke insert, update, delete, truncate on public.members from authenticated;
grant select, insert on public.events to authenticated;
grant select on public.members to authenticated;

do $$
begin
  execute format('grant usage on sequence %s to authenticated', pg_get_serial_sequence('public.events', 'seq'));
end $$;

-- ---------------------------------------------------------------------------
-- Realtime: nieuwe regels in het logboek direct naar het andere apparaat
-- ---------------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.events;
exception
  when duplicate_object then null;
end $$;
