-- Cola Roxy -> Vella, variante de ACCESO LIMITADO. NO aplicada en ningun proyecto. Revisar antes de ejecutar.
-- Diseno: la tabla vive en un esquema privado que la API no expone. El puente usa la clave PUBLICABLE (anon)
-- mas un secreto propio de la cola, y solo puede llamar a las 9 funciones vella_*. No usa la clave de servicio.
-- Perder el secreto da acceso solo a esta cola. Revocar = cambiar el hash (vella_private.secret).
-- Antes de ejecutar: pgcrypto no hace falta (se usa sha256 nativo de PostgreSQL 11+).

create schema if not exists vella_private;

create table if not exists vella_private.queue (
  id text primary key,
  device text not null,
  key text not null,
  text text,
  answer text,
  status text not null check (status in ('pending','claimed','answered','delivered','expired')),
  created_at bigint not null,
  expires_at bigint not null,
  claimed_until bigint not null default 0,
  wake_count int not null default 0,
  last_wake_at bigint not null default 0,
  unique (device, key)
);
create index if not exists vella_queue_status_idx on vella_private.queue (status, expires_at);

-- una sola fila: hash SHA-256 del secreto de la cola. El secreto en claro NUNCA entra en SQL.
create table if not exists vella_private.secret (
  id int primary key default 1 check (id = 1),
  hash bytea not null check (octet_length(hash) = 32)
);

revoke all on schema vella_private from public, anon, authenticated;
revoke all on all tables in schema vella_private from public, anon, authenticated;

create or replace function vella_private.check_secret(p text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p is null or p = '' or (select hash from vella_private.secret) is distinct from sha256(convert_to(p, 'UTF8')) then
    raise exception 'FORBIDDEN' using errcode = '28000';
  end if;
end $$;

create or replace function public.vella_insert(p_secret text, p_rec jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r vella_private.queue;
begin
  perform vella_private.check_secret(p_secret);
  insert into vella_private.queue (id, device, key, text, answer, status, created_at, expires_at, claimed_until)
  values (p_rec->>'id', p_rec->>'device', p_rec->>'key', p_rec->>'text', null, 'pending',
          (p_rec->>'created_at')::bigint, (p_rec->>'expires_at')::bigint, 0)
  on conflict (device, key) do nothing
  returning * into r;
  if r.id is not null then return jsonb_build_object('ok', true); end if;
  select * into r from vella_private.queue where device = p_rec->>'device' and key = p_rec->>'key';
  return jsonb_build_object('ok', false, 'existing', to_jsonb(r));
end $$;

create or replace function public.vella_get(p_secret text, p_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r vella_private.queue;
begin
  perform vella_private.check_secret(p_secret);
  select * into r from vella_private.queue where id = p_id;
  if r.id is null then return null; end if;
  return to_jsonb(r);
end $$;

-- Reserva atomica del derecho a avisar a Vella: solo UN llamador gana por intervalo (deduplicacion de avisos).
create or replace function public.vella_mark_wake(p_secret text, p_id text, p_now bigint, p_gap bigint, p_max int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r vella_private.queue;
begin
  perform vella_private.check_secret(p_secret);
  update vella_private.queue q set wake_count = q.wake_count + 1, last_wake_at = p_now
  where q.id = p_id and q.status = 'pending' and q.expires_at > p_now and q.wake_count < p_max
    and (q.last_wake_at = 0 or p_now - q.last_wake_at >= p_gap)
  returning * into r;
  if r.id is null then return null; end if;
  return to_jsonb(r);
end $$;

-- Lo tomado cuya reserva vencio sin respuesta vuelve a 'pending'. Devuelve los IDs recuperados.
create or replace function public.vella_recover_leases(p_secret text, p_now bigint) returns text[]
language plpgsql security definer set search_path = '' as $$
begin
  perform vella_private.check_secret(p_secret);
  return coalesce((select array_agg(id) from vella_private.recover_at(p_now) as id), '{}');
end $$;

create or replace function public.vella_list_due(p_secret text, p_now bigint, p_gap bigint, p_max int, p_limit int) returns text[]
language plpgsql security definer set search_path = '' as $$
begin
  perform vella_private.check_secret(p_secret);
  return coalesce((select array_agg(id order by created_at) from (
    select id, created_at from vella_private.queue
    where status = 'pending' and expires_at > p_now and wake_count < p_max and (last_wake_at = 0 or p_now - last_wake_at >= p_gap)
    order by created_at limit least(greatest(p_limit, 1), 100)) s), '{}');
end $$;

-- compara y cambia: solo si el estado actual esta en p_from. Devuelve la fila nueva o null.
create or replace function public.vella_cas(p_secret text, p_id text, p_from text[], p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r vella_private.queue;
begin
  perform vella_private.check_secret(p_secret);
  update vella_private.queue q set
    status = coalesce(p_patch->>'status', q.status),
    text = case when p_patch ? 'text' then p_patch->>'text' else q.text end,
    answer = case when p_patch ? 'answer' then p_patch->>'answer' else q.answer end,
    claimed_until = coalesce((p_patch->>'claimed_until')::bigint, q.claimed_until)
  where q.id = p_id and q.status = any (p_from)
  returning * into r;
  if r.id is null then return null; end if;
  return to_jsonb(r);
end $$;

create or replace function public.vella_list_pending(p_secret text, p_now bigint, p_limit int) returns text[]
language plpgsql security definer set search_path = '' as $$
begin
  perform vella_private.check_secret(p_secret);
  return coalesce((select array_agg(id order by created_at) from (
    select id, created_at from vella_private.queue where status = 'pending' and expires_at > p_now order by created_at limit least(greatest(p_limit, 1), 100)
  ) s), '{}');
end $$;

create or replace function public.vella_count_open(p_secret text, p_device text, p_now bigint) returns int
language plpgsql security definer set search_path = '' as $$
begin
  perform vella_private.check_secret(p_secret);
  return (select count(*)::int from vella_private.queue where device = p_device and status in ('pending','claimed') and expires_at > p_now);
end $$;

create or replace function vella_private.recover_at(p_now bigint) returns setof text
language sql security definer set search_path = '' as $$
  update vella_private.queue set status = 'pending', claimed_until = 0
  where status = 'claimed' and claimed_until <= p_now and expires_at > p_now
  returning id
$$;

-- borrado: texto entregado o vencido se vacia; filas vencidas hace mas de 24 h se eliminan.
create or replace function vella_private.purge_at(p_now bigint) returns int
language plpgsql security definer set search_path = '' as $$
declare n int := 0; k int;
begin
  perform vella_private.recover_at(p_now); -- reservas abandonadas vuelven a la cola aunque nadie consulte
  update vella_private.queue set text = null, answer = null where status = 'delivered' and (text is not null or answer is not null);
  get diagnostics k = row_count; n := n + k;
  update vella_private.queue set text = null, answer = null, status = 'expired'
    where status in ('pending','claimed','answered') and expires_at <= p_now;
  get diagnostics k = row_count; n := n + k;
  delete from vella_private.queue where status in ('expired','delivered') and expires_at <= p_now - 86400000;
  return n;
end $$;

create or replace function public.vella_purge(p_secret text, p_now bigint) returns int
language plpgsql security definer set search_path = '' as $$
begin
  perform vella_private.check_secret(p_secret);
  return vella_private.purge_at(p_now);
end $$;

-- Borrado automatico aunque no llegue ninguna pregunta nueva: pg_cron cada minuto (si la extension esta disponible).
create or replace function vella_private.purge_now() returns int
language sql security definer set search_path = '' as
$$ select vella_private.purge_at((extract(epoch from clock_timestamp()) * 1000)::bigint) $$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('vella-purge', '* * * * *', 'select vella_private.purge_now()');
  else
    raise notice 'pg_cron no disponible: habilitarlo en el panel (Database > Extensions) y repetir este bloque. Sin el, solo hay borrado al preguntar.';
  end if;
end $$;

-- Permisos: nada para PUBLIC; solo anon/authenticated pueden EJECUTAR las 9 funciones vella_* (cada una exige el secreto).
revoke all on function vella_private.check_secret(text), vella_private.recover_at(bigint), vella_private.purge_at(bigint), vella_private.purge_now() from public, anon, authenticated;
revoke all on function public.vella_insert(text, jsonb), public.vella_get(text, text), public.vella_cas(text, text, text[], jsonb),
  public.vella_list_pending(text, bigint, int), public.vella_count_open(text, text, bigint), public.vella_purge(text, bigint),
  public.vella_mark_wake(text, text, bigint, bigint, int), public.vella_recover_leases(text, bigint), public.vella_list_due(text, bigint, bigint, int, int) from public;
grant execute on function public.vella_insert(text, jsonb), public.vella_get(text, text), public.vella_cas(text, text, text[], jsonb),
  public.vella_list_pending(text, bigint, int), public.vella_count_open(text, text, bigint), public.vella_purge(text, bigint),
  public.vella_mark_wake(text, text, bigint, bigint, int), public.vella_recover_leases(text, bigint), public.vella_list_due(text, bigint, bigint, int, int) to anon, authenticated;

-- DESPUES de aplicar este archivo (el hash se calcula FUERA del chat; el secreto jamas se pega en SQL):
--   insert into vella_private.secret (id, hash) values (1, decode('<SHA256_HEX_DEL_SECRETO>', 'hex'))
--   on conflict (id) do update set hash = excluded.hash;   -- rotar o revocar
