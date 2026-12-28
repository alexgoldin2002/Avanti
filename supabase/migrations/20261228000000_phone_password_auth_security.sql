-- Phone + password auth support: profile SMS flag, hashed OTP challenges, and rate limits.
-- Challenges and rate-limit rows are not readable through the public API.

alter table public.user_profiles
  add column if not exists sms_notifications_enabled boolean default true;

create table if not exists public.sms_messages (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete set null,
  phone text not null,
  body text not null,
  message_type text,
  trip_id uuid,
  status text default 'sent',
  provider_message_id text,
  error_message text,
  created_at timestamp with time zone default timezone('utc'::text, now())
);

alter table public.sms_messages enable row level security;

create table if not exists public.phone_auth_challenges (
  id uuid primary key default gen_random_uuid(),
  phone_e164 text not null,
  purpose text not null check (purpose in ('signup', 'reset')),
  code_hash text not null,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists phone_auth_challenges_lookup_idx
  on public.phone_auth_challenges (phone_e164, purpose, created_at desc);

alter table public.phone_auth_challenges enable row level security;
revoke all on table public.phone_auth_challenges from anon, authenticated, public;

create table if not exists public.auth_rate_limits (
  id bigserial primary key,
  bucket text not null,
  created_at timestamptz not null default now()
);

create index if not exists auth_rate_limits_bucket_created_idx
  on public.auth_rate_limits (bucket, created_at desc);

alter table public.auth_rate_limits enable row level security;
revoke all on table public.auth_rate_limits from anon, authenticated, public;

create or replace function public.create_phone_auth_challenge(
  p_phone text,
  p_purpose text,
  p_code_hash text,
  p_ttl_seconds integer default 600
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_phone is null or p_phone !~ '^\+[0-9]{10,15}$' then
    raise exception 'invalid phone';
  end if;
  if p_purpose not in ('signup', 'reset') then
    raise exception 'invalid purpose';
  end if;
  if p_code_hash is null or length(p_code_hash) < 32 then
    raise exception 'invalid code hash';
  end if;

  update public.phone_auth_challenges
    set consumed_at = now()
  where phone_e164 = p_phone
    and purpose = p_purpose
    and consumed_at is null;

  insert into public.phone_auth_challenges (phone_e164, purpose, code_hash, expires_at)
  values (p_phone, p_purpose, p_code_hash, now() + make_interval(secs => greatest(60, least(p_ttl_seconds, 900))));
end;
$$;

create or replace function public.verify_phone_auth_challenge(
  p_phone text,
  p_purpose text,
  p_code_hash text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  challenge public.phone_auth_challenges%rowtype;
begin
  select * into challenge
  from public.phone_auth_challenges
  where phone_e164 = p_phone
    and purpose = p_purpose
    and consumed_at is null
  order by created_at desc
  limit 1
  for update;

  if not found then
    return false;
  end if;

  if challenge.expires_at < now() or challenge.attempts >= challenge.max_attempts then
    update public.phone_auth_challenges
      set consumed_at = now()
    where id = challenge.id;
    return false;
  end if;

  if challenge.code_hash <> p_code_hash then
    update public.phone_auth_challenges
      set attempts = attempts + 1,
          consumed_at = case when attempts + 1 >= max_attempts then now() else consumed_at end
    where id = challenge.id;
    return false;
  end if;

  update public.phone_auth_challenges
    set consumed_at = now()
  where id = challenge.id;
  return true;
end;
$$;

create or replace function public.check_auth_rate_limit(
  p_bucket text,
  p_max integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  recent_count integer;
begin
  if p_bucket is null or length(p_bucket) < 16 or length(p_bucket) > 128 then
    return false;
  end if;

  delete from public.auth_rate_limits
  where created_at < now() - interval '2 hours';

  select count(*) into recent_count
  from public.auth_rate_limits
  where bucket = p_bucket
    and created_at > now() - make_interval(secs => greatest(30, least(p_window_seconds, 3600)));

  if recent_count >= greatest(1, least(p_max, 30)) then
    return false;
  end if;

  insert into public.auth_rate_limits (bucket) values (p_bucket);
  return true;
end;
$$;

revoke all on function public.create_phone_auth_challenge(text, text, text, integer) from public;
revoke all on function public.verify_phone_auth_challenge(text, text, text) from public;
revoke all on function public.check_auth_rate_limit(text, integer, integer) from public;
grant execute on function public.create_phone_auth_challenge(text, text, text, integer) to anon, authenticated;
grant execute on function public.verify_phone_auth_challenge(text, text, text) to anon, authenticated;
grant execute on function public.check_auth_rate_limit(text, integer, integer) to anon, authenticated;
