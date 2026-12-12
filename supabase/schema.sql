-- Base de la réservation en ligne de L'atelier by S.
-- À coller une fois dans Supabase > SQL Editor > New query, puis « Run ».

-- 1. Catalogue publié par l'app de Sara (prestations, prix, durées, horaires, créneaux déjà pris)
create table if not exists public.catalog (
  id int primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.catalog enable row level security;
drop policy if exists "catalogue lisible par tous" on public.catalog;
create policy "catalogue lisible par tous" on public.catalog for select using (true);
drop policy if exists "catalogue modifiable par Sara" on public.catalog;
create policy "catalogue modifiable par Sara" on public.catalog for all to authenticated using (true) with check (true);

-- 2. Demandes de réservation des clientes
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  first text not null,
  last text not null,
  tel text not null,
  email text,
  note text,
  date date not null,
  time text not null,
  dur int not null,
  items jsonb not null,
  total numeric(10,2) not null,
  deposit numeric(10,2) not null,
  status text not null default 'awaiting_payment'
    check (status in ('awaiting_payment','pending','accepted','refused','expired','cancelled')),
  stripe_session text,
  stripe_pi text,
  decided_at timestamptz
);
alter table public.bookings enable row level security;
-- Les clientes ne lisent ni ne modifient jamais la table directement : seule Sara (connectée) y a accès.
drop policy if exists "demandes gérées par Sara" on public.bookings;
create policy "demandes gérées par Sara" on public.bookings for all to authenticated using (true) with check (true);

create or replace function public._hm(t text) returns int language sql immutable as
$$ select split_part(t, ':', 1)::int * 60 + split_part(t, ':', 2)::int $$;

-- 3. Créneaux occupés, sans aucun nom ni téléphone (lisible par la page de réservation)
create or replace function public.busy_slots(d_from date, d_to date)
returns table(date text, "time" text, dur int)
language sql stable security definer set search_path = public as $$
  select to_char(b.date, 'YYYY-MM-DD'), b.time, b.dur
  from bookings b
  where b.date between d_from and d_to
    and (b.status in ('pending','accepted')
         or (b.status = 'awaiting_payment' and b.created_at > now() - interval '35 minutes'))
$$;
grant execute on function public.busy_slots(date, date) to anon, authenticated;

-- 4. Création d'une demande : prix, durée et acompte recalculés ici à partir du catalogue
--    (on ne fait jamais confiance au montant envoyé par le navigateur), et créneau revérifié.
create or replace function public.insert_booking(b jsonb, st text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  cat jsonb; it jsonb; s jsonb; ids text[]; tot numeric := 0; d int := 0;
  pct numeric; st_min int; new_id uuid; dt date := (b->>'date')::date; tm text := b->>'time';
begin
  select data into cat from catalog where id = 1;
  if cat is null or coalesce((cat->>'closed')::boolean, false) then raise exception 'closed'; end if;
  if tm !~ '^\d{2}:\d{2}$' then raise exception 'bad_time'; end if;
  if coalesce(b->>'first','') = '' or coalesce(b->>'last','') = '' or coalesce(b->>'tel','') = '' then raise exception 'missing_fields'; end if;
  if dt < current_date or dt > current_date + coalesce((cat->>'maxDays')::int, 60) then raise exception 'bad_date'; end if;
  if jsonb_typeof(b->'items') is distinct from 'array' then raise exception 'no_items'; end if;
  select array_agg(x->>'id') into ids from jsonb_array_elements(b->'items') x;
  if ids is null then raise exception 'no_items'; end if;
  foreach it in array (select array_agg(x) from jsonb_array_elements(b->'items') x) loop
    select x into s from jsonb_array_elements(cat->'services') x where x->>'id' = it->>'id';
    if s is null then raise exception 'unknown_service'; end if;
    tot := tot + (s->>'price')::numeric;
    d := d + coalesce((s->>'dur')::int, 30);
  end loop;
  pct := coalesce((cat->>'depositPct')::numeric, 30);
  st_min := _hm(tm);
  -- dans les horaires d'ouverture de ce jour-là
  if not exists (select 1 from jsonb_array_elements(coalesce(cat->'hours'->(extract(dow from dt)::int::text), '[]'::jsonb)) h
                 where st_min >= _hm(h->>0) and st_min + d <= _hm(h->>1)) then
    raise exception 'closed_hours';
  end if;
  -- chevauchement avec une autre demande ou un rendez-vous de l'agenda de Sara
  if exists (select 1 from busy_slots(dt, dt) z where st_min < _hm(z.time) + z.dur and st_min + d > _hm(z.time))
     or exists (select 1 from jsonb_array_elements(coalesce(cat->'busy','[]'::jsonb)) z
                where z->>'date' = to_char(dt,'YYYY-MM-DD')
                  and st_min < _hm(z->>'time') + coalesce((z->>'dur')::int,60) and st_min + d > _hm(z->>'time')) then
    raise exception 'slot_taken';
  end if;
  insert into bookings(first,last,tel,email,note,date,time,dur,items,total,deposit,status)
  values (left(b->>'first',60), left(b->>'last',60), left(b->>'tel',30), left(b->>'email',120), left(b->>'note',500),
          dt, tm, d,
          (select jsonb_agg(jsonb_build_object('id',x->>'id','name',x->>'name','price',(x->>'price')::numeric))
             from jsonb_array_elements(cat->'services') x where x->>'id' = any(ids)),
          tot, round(tot * pct / 100, 2), st)
  returning id into new_id;
  return jsonb_build_object('id', new_id, 'total', tot, 'deposit', round(tot * pct / 100, 2), 'dur', d);
end $$;
revoke all on function public.insert_booking(jsonb, text) from public, anon, authenticated;
-- Seul le serveur (fonction booking-checkout, clé « service_role ») peut l'appeler : pas de demande sans paiement.
