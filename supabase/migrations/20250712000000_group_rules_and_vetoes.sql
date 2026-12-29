-- Group rules (how the group decides) + private vetoes in Round 1.
--
-- Before voting opens, each traveler picks a rule. The most popular wins and a tie
-- goes to the organizer's pick. The winner is locked in when voting opens.
--   majority_veto  most votes wins, each person can take one place off the list
--   majority       most votes wins, no vetoes
--   everyone       any "no" takes a place off the list
--
-- Vetoes are private: only the person who used one can read it. Everyone else just
-- sees that a place is off the list. At least two places always stay.
-- Safe to re-run.

alter table public.travelers
  add column if not exists vote_rule_choice text
  check (vote_rule_choice in ('majority_veto', 'majority', 'everyone'));

alter table public.trips
  add column if not exists vote_rule text
  check (vote_rule in ('majority_veto', 'majority', 'everyone'));

comment on column public.trips.vote_rule is
  'Set when voting opens. Null while the group is still choosing, and on trips that opened voting before group rules existed (treated as majority).';

alter table public.destination_analysis
  add column if not exists vetoed boolean not null default false;

create table if not exists public.destination_vetoes (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  traveler_id uuid not null references public.travelers(id) on delete cascade,
  destination_analysis_id uuid not null references public.destination_analysis(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (destination_analysis_id)
);

create index if not exists destination_vetoes_trip_id_idx on public.destination_vetoes (trip_id);
create index if not exists destination_vetoes_traveler_id_idx on public.destination_vetoes (traveler_id);

-- ─── Private helpers ─────────────────────────────────────────────────────────

-- The signed-in user's traveler row, matched the same way as findTravelerForUser.
create or replace function private.my_traveler_id(p_trip_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select tr.id
  from public.travelers tr
  where tr.trip_id = p_trip_id
    and auth.uid() is not null
    and (
      tr.user_id = auth.uid()
      or lower(tr.email) = (
        select lower(up.email) from public.user_profiles up
        where up.user_id = auth.uid() and coalesce(up.email, '') <> ''
        limit 1
      )
    )
  order by (tr.user_id is not distinct from auth.uid()) desc
  limit 1;
$$;

create or replace function private.leading_vote_rule(p_trip_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  with voters as (
    select tr.role, tr.vote_rule_choice
    from public.travelers tr
    where tr.trip_id = p_trip_id
      and tr.fills_own_preferences and tr.can_vote
      and tr.status is distinct from 'pending'
  ),
  suggested as (
    select coalesce(
      (select v.vote_rule_choice from voters v where v.role = 'organizer' limit 1),
      'majority_veto'
    ) as rule
  )
  select coalesce(
    (
      select v.vote_rule_choice
      from voters v, suggested s
      where v.vote_rule_choice is not null
      group by v.vote_rule_choice, s.rule
      order by count(*) desc,
        (v.vote_rule_choice = s.rule) desc,
        (v.vote_rule_choice = 'majority_veto') desc,
        v.vote_rule_choice
      limit 1
    ),
    (select rule from suggested)
  );
$$;

revoke all on function private.my_traveler_id(uuid) from public;
revoke all on function private.leading_vote_rule(uuid) from public;
grant execute on function private.my_traveler_id(uuid) to authenticated, service_role;

-- ─── Privacy ─────────────────────────────────────────────────────────────────

alter table public.destination_vetoes enable row level security;
revoke all on public.destination_vetoes from anon, authenticated;
grant select on public.destination_vetoes to authenticated;

drop policy if exists "Travelers read own vetoes" on public.destination_vetoes;
create policy "Travelers read own vetoes"
  on public.destination_vetoes for select
  using (traveler_id = (select private.my_traveler_id(trip_id)));

-- ─── Lock the rule when voting opens, clear it when Step 2 is reset ──────────

create or replace function private.lock_vote_rule()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.voting_round is null then
    new.vote_rule := null;
  elsif old.voting_round is null then
    new.vote_rule := private.leading_vote_rule(new.id);
  else
    new.vote_rule := old.vote_rule;
  end if;
  return new;
end;
$$;

drop trigger if exists trips_lock_vote_rule on public.trips;
create trigger trips_lock_vote_rule
  before update of voting_round, vote_rule on public.trips
  for each row execute function private.lock_vote_rule();

-- ─── What the app calls ──────────────────────────────────────────────────────

create or replace function public.group_rules_state(p_trip_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me public.travelers%rowtype;
  v_trip public.trips%rowtype;
  v_rule text;
  v_used integer;
  v_left integer;
begin
  select * into v_me from public.travelers where id = private.my_traveler_id(p_trip_id);
  if v_me.id is null then
    raise exception 'Not a trip member';
  end if;
  select * into v_trip from public.trips where id = p_trip_id;

  v_rule := case
    when v_trip.voting_round is null then private.leading_vote_rule(p_trip_id)
    else coalesce(v_trip.vote_rule, 'majority')
  end;
  select count(*) into v_used from public.destination_vetoes where traveler_id = v_me.id;
  select count(*) into v_left from public.destination_analysis
    where trip_id = p_trip_id and pushed_to_vote;

  return jsonb_build_object(
    'rule', v_rule,
    'locked', v_trip.voting_round is not null,
    'canChoose', v_me.fills_own_preferences and v_me.can_vote,
    'myChoice', v_me.vote_rule_choice,
    'organizerChoice', (
      select tr.vote_rule_choice from public.travelers tr
      where tr.trip_id = p_trip_id and tr.role = 'organizer' limit 1
    ),
    'counts', (
      select jsonb_object_agg(r.rule, (
        select count(*) from public.travelers tr
        where tr.trip_id = p_trip_id and tr.vote_rule_choice = r.rule
          and tr.fills_own_preferences and tr.can_vote
          and tr.status is distinct from 'pending'
      ))
      from (values ('majority_veto'), ('majority'), ('everyone')) as r(rule)
    ),
    'voters', (
      select count(*) from public.travelers tr
      where tr.trip_id = p_trip_id
        and tr.fills_own_preferences and tr.can_vote
        and tr.status is distinct from 'pending'
    ),
    'vetoesUsed', v_used,
    'canVeto', coalesce(v_trip.voting_round, 0) = 1
      and v_trip.round_one_closed_at is null
      and (v_trip.round_one_deadline_at is null or v_trip.round_one_deadline_at > now())
      and v_me.fills_own_preferences and v_me.can_vote
      and not v_me.round_one_submitted
      and v_left > 2
      and (v_rule = 'everyone' or (v_rule = 'majority_veto' and v_used = 0)),
    'placesLeft', v_left,
    'offTheList', (
      select coalesce(jsonb_agg(da.destination_name order by da.destination_name), '[]'::jsonb)
      from public.destination_analysis da
      where da.trip_id = p_trip_id and da.vetoed
    )
  );
end;
$$;

create or replace function public.choose_vote_rule(p_trip_id uuid, p_rule text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me public.travelers%rowtype;
  v_round integer;
begin
  if p_rule is null or p_rule not in ('majority_veto', 'majority', 'everyone') then
    raise exception 'Unknown rule';
  end if;
  select * into v_me from public.travelers where id = private.my_traveler_id(p_trip_id);
  if v_me.id is null or v_me.status is not distinct from 'pending' then
    raise exception 'Not a trip member';
  end if;
  if not (v_me.fills_own_preferences and v_me.can_vote) then
    raise exception 'Someone else is deciding for you on this trip';
  end if;
  select voting_round into v_round from public.trips where id = p_trip_id for share;
  if v_round is not null then
    raise exception 'Voting has started, so the rules are locked in';
  end if;

  update public.travelers set vote_rule_choice = p_rule where id = v_me.id;
  return public.group_rules_state(p_trip_id);
end;
$$;

create or replace function public.veto_destination(p_destination_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trip public.trips%rowtype;
  v_me public.travelers%rowtype;
  v_trip_id uuid;
  v_on_list boolean;
  v_left integer;
  v_rule text;
begin
  select trip_id into v_trip_id from public.destination_analysis where id = p_destination_id;
  select * into v_me from public.travelers where id = private.my_traveler_id(v_trip_id);
  if v_me.id is null then
    raise exception 'Not a trip member';
  end if;

  -- Locking the trip makes vetoes on it happen one at a time.
  select * into v_trip from public.trips where id = v_trip_id for update;
  select * into v_me from public.travelers where id = v_me.id;
  v_rule := coalesce(v_trip.vote_rule, 'majority');

  if v_rule = 'majority' then
    raise exception 'Your group decided not to have vetoes';
  end if;
  if coalesce(v_trip.voting_round, 0) <> 1
     or v_trip.round_one_closed_at is not null
     or (v_trip.round_one_deadline_at is not null and v_trip.round_one_deadline_at <= now()) then
    raise exception 'You can only take a place off the list during Round 1';
  end if;
  if not (v_me.fills_own_preferences and v_me.can_vote) then
    raise exception 'Someone else is deciding for you on this trip';
  end if;
  if v_me.round_one_submitted then
    raise exception 'Your ranking is already in, so it is too late to take a place off the list';
  end if;
  if v_rule = 'majority_veto'
     and exists (select 1 from public.destination_vetoes where traveler_id = v_me.id) then
    raise exception 'You have already used your veto';
  end if;

  select pushed_to_vote into v_on_list from public.destination_analysis where id = p_destination_id;
  if not coalesce(v_on_list, false) then
    raise exception 'That place is already off the list';
  end if;
  select count(*) into v_left from public.destination_analysis
    where trip_id = v_trip_id and pushed_to_vote;
  if v_left <= 2 then
    raise exception 'Only two places are left, so they both stay';
  end if;

  insert into public.destination_vetoes (trip_id, traveler_id, destination_analysis_id)
    values (v_trip_id, v_me.id, p_destination_id);
  update public.destination_analysis
    set pushed_to_vote = false, vetoed = true
    where id = p_destination_id;
  update public.trips set total_cards = v_left - 1 where id = v_trip_id;

  return public.group_rules_state(v_trip_id);
end;
$$;

revoke all on function public.group_rules_state(uuid) from public, anon;
revoke all on function public.choose_vote_rule(uuid, text) from public, anon;
revoke all on function public.veto_destination(uuid) from public, anon;
grant execute on function public.group_rules_state(uuid) to authenticated;
grant execute on function public.choose_vote_rule(uuid, text) to authenticated;
grant execute on function public.veto_destination(uuid) to authenticated;
