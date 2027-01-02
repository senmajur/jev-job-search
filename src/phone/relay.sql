-- The mailbox between the laptop and the phone, for a Supabase project of the person's own.
-- Everything in `body` is encrypted before it gets here. The table itself is closed to every
-- caller: the four functions are the only way in, and each needs the box's own long name.
create schema if not exists relay;
revoke all on schema relay from public, anon, authenticated;

create table if not exists relay.letters (
  box text not null,
  slot text not null check (length(slot) between 1 and 120),
  body text not null check (length(body) <= 2500000),
  at timestamptz not null default now(),
  primary key (box, slot)
);
alter table relay.letters enable row level security;
revoke all on relay.letters from public, anon, authenticated;

create or replace function relay.named(p_box text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if p_box is null or p_box !~ '^[0-9a-f]{64}$' then raise exception 'no such box'; end if;
  return encode(sha256(convert_to(p_box, 'UTF8')), 'hex');
end $$;

create or replace function public.relay_put(p_box text, p_slot text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare b text := relay.named(p_box);
begin
  delete from relay.letters where at < now() - interval '30 days';
  if (select count(*) from relay.letters) >= 1000 and not exists (select 1 from relay.letters where box = b and slot = p_slot) then
    raise exception 'the mailbox is full';
  end if;
  insert into relay.letters (box, slot, body) values (b, p_slot, p_body)
  on conflict (box, slot) do update set body = excluded.body, at = now();
end $$;

create or replace function public.relay_list(p_box text, p_prefix text) returns table (slot text, body text)
language sql security definer set search_path = '' as $$
  select l.slot, l.body from relay.letters l
  where l.box = relay.named(p_box) and starts_with(l.slot, p_prefix) order by l.at limit 200
$$;

create or replace function public.relay_drop(p_box text, p_slot text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from relay.letters where box = relay.named(p_box) and slot = p_slot;
  return found;
end $$;

-- Empties a box: used when the person pairs again, so the old code opens nothing.
create or replace function public.relay_clear(p_box text) returns void
language sql security definer set search_path = '' as $$
  delete from relay.letters where box = relay.named(p_box)
$$;

revoke all on function relay.named(text) from public;
revoke all on function public.relay_put(text, text, text), public.relay_list(text, text), public.relay_drop(text, text), public.relay_clear(text) from public, authenticated;
grant execute on function public.relay_put(text, text, text), public.relay_list(text, text), public.relay_drop(text, text), public.relay_clear(text) to anon;
