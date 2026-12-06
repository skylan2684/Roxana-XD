-- Prueba del esquema en PostgreSQL real (ejecutar con psql en una base vacia de prueba). Falla si algo no se cumple.
\set ON_ERROR_STOP on
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
\i sql/vella_queue.sql
insert into vella_private.secret (id, hash) values (1, sha256(convert_to('secreto-ficticio-1','UTF8')));

create or replace function pg_temp.must_fail(sql text, expect text) returns void language plpgsql as $$
begin execute sql; raise exception 'DEBIO FALLAR: %', sql;
exception when others then if sqlerrm not like '%'||expect||'%' then raise exception 'fallo distinto (%): %', sqlerrm, sql; end if; end $$;

set role anon;
-- el rol anon NO puede tocar la tabla ni el esquema privado
select pg_temp.must_fail($q$select * from vella_private.queue$q$, 'permission denied');
select pg_temp.must_fail($q$select vella_private.purge_now()$q$, 'permission denied');
select pg_temp.must_fail($q$delete from vella_private.queue$q$, 'permission denied');
-- sin secreto o con secreto malo: FORBIDDEN
select pg_temp.must_fail($q$select public.vella_get('mala','x')$q$, 'FORBIDDEN');
select pg_temp.must_fail($q$select public.vella_insert('', '{}'::jsonb)$q$, 'FORBIDDEN');
select pg_temp.must_fail($q$select public.vella_purge(null, 0)$q$, 'FORBIDDEN');

-- flujo: insertar, duplicado, cas, listado, conteo
select public.vella_insert('secreto-ficticio-1', '{"id":"A1","device":"samsung","key":"k1","text":"pregunta","created_at":1000,"expires_at":61000}');
do $$ declare r jsonb; begin
  r := public.vella_insert('secreto-ficticio-1', '{"id":"A2","device":"samsung","key":"k1","text":"otra","created_at":1001,"expires_at":61001}');
  if (r->>'ok')::boolean or r->'existing'->>'id' <> 'A1' then raise exception 'idempotencia: %', r; end if;
  r := public.vella_insert('secreto-ficticio-1', '{"id":"B1","device":"aiwa","key":"k1","text":"p aiwa","created_at":1002,"expires_at":61002}');
  if not (r->>'ok')::boolean then raise exception 'misma clave otro dispositivo: %', r; end if;
  if public.vella_list_pending('secreto-ficticio-1', 2000, 10) <> array['A1','B1'] then raise exception 'listado'; end if;
  if public.vella_count_open('secreto-ficticio-1','samsung',2000) <> 1 then raise exception 'conteo'; end if;
  r := public.vella_cas('secreto-ficticio-1','A1',array['pending','claimed'],'{"status":"claimed","claimed_until":9000}');
  if r->>'status' <> 'claimed' then raise exception 'cas1 %', r; end if;
  r := public.vella_cas('secreto-ficticio-1','A1',array['pending'],'{"status":"answered","answer":"x"}');
  if r is not null then raise exception 'cas debio rechazar (estado ya no es pending)'; end if;
  r := public.vella_cas('secreto-ficticio-1','A1',array['pending','claimed'],'{"status":"answered","answer":"respuesta"}');
  if r->>'answer' <> 'respuesta' then raise exception 'cas2'; end if;
  r := public.vella_cas('secreto-ficticio-1','A1',array['answered'],'{"status":"delivered"}');
  if r->>'status' <> 'delivered' then raise exception 'cas3'; end if;
end $$;

-- borrado: entregado -> sin texto; vencido -> expired sin texto; lo viejo se elimina
do $$ declare r jsonb; n int; begin
  n := public.vella_purge('secreto-ficticio-1', 2000);
  r := public.vella_get('secreto-ficticio-1','A1');
  if r->>'text' is not null or r->>'answer' is not null or r->>'status' <> 'delivered' then raise exception 'purge entregado %', r; end if;
  n := public.vella_purge('secreto-ficticio-1', 70000);
  r := public.vella_get('secreto-ficticio-1','B1');
  if r->>'status' <> 'expired' or r->>'text' is not null then raise exception 'purge vencido %', r; end if;
  n := public.vella_purge('secreto-ficticio-1', 70000 + 86400000);
  if public.vella_get('secreto-ficticio-1','B1') is not null then raise exception 'no elimino fila vieja'; end if;
end $$;
reset role;

-- avisos: reserva atomica por intervalo, tope de avisos y recuperacion de reservas abandonadas
set role anon;
do $$ declare r jsonb; begin
  perform public.vella_insert('secreto-ficticio-1', '{"id":"W1","device":"samsung","key":"kw","text":"p","created_at":100000,"expires_at":700000}');
  if public.vella_mark_wake('secreto-ficticio-1','W1',100100,15000,3) is null then raise exception 'primer aviso debio reservarse'; end if;
  if public.vella_mark_wake('secreto-ficticio-1','W1',100200,15000,3) is not null then raise exception 'segundo aviso dentro del intervalo debio negarse (deduplicacion)'; end if;
  if public.vella_list_due('secreto-ficticio-1',100200,15000,3,10) <> '{}' then raise exception 'no debia estar vencido el intervalo'; end if;
  if public.vella_list_due('secreto-ficticio-1',115200,15000,3,10) <> array['W1'] then raise exception 'debia estar listo para re-avisar'; end if;
  if public.vella_mark_wake('secreto-ficticio-1','W1',115200,15000,3) is null then raise exception 'segundo aviso tras el intervalo'; end if;
  if public.vella_mark_wake('secreto-ficticio-1','W1',130300,15000,3) is null then raise exception 'tercer aviso'; end if;
  if public.vella_mark_wake('secreto-ficticio-1','W1',200000,15000,3) is not null then raise exception 'sobrepaso el tope de avisos'; end if;
  -- tomada y abandonada: tras vencer la reserva vuelve a pending y se puede avisar otra vez
  perform public.vella_insert('secreto-ficticio-1', '{"id":"W2","device":"samsung","key":"kw2","text":"p","created_at":100001,"expires_at":700000}');
  perform public.vella_cas('secreto-ficticio-1','W2',array['pending'],'{"status":"claimed","claimed_until":160000}');
  if public.vella_recover_leases('secreto-ficticio-1',150000) <> '{}' then raise exception 'reserva vigente no debia recuperarse'; end if;
  if public.vella_recover_leases('secreto-ficticio-1',160000) <> array['W2'] then raise exception 'reserva vencida debia recuperarse'; end if;
  if public.vella_get('secreto-ficticio-1','W2')->>'status' <> 'pending' then raise exception 'W2 debia quedar pending'; end if;
  -- el secreto sigue siendo obligatorio en las funciones nuevas
  begin perform public.vella_mark_wake('mala','W1',1,1,1); raise exception 'sin secreto'; exception when others then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
  begin perform public.vella_recover_leases('', 1); raise exception 'sin secreto'; exception when others then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
  begin perform public.vella_list_due(null, 1,1,1,1); raise exception 'sin secreto'; exception when others then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
end $$;
reset role;

-- recuperacion y borrado SIN trafico: purge_now() (lo que ejecuta pg_cron) tambien devuelve a la cola lo abandonado
insert into vella_private.queue (id, device, key, text, status, created_at, expires_at, claimed_until)
  values ('R1','samsung','kr','texto','claimed', 1, (extract(epoch from clock_timestamp())*1000)::bigint + 600000, 1);
select vella_private.purge_now();
do $$ begin
  if (select status from vella_private.queue where id='R1') <> 'pending' then raise exception 'purge_now no recupero la reserva abandonada'; end if;
end $$;

-- borrado automatico SIN pasar por una pregunta: purge_now() (lo que ejecuta pg_cron)
insert into vella_private.queue (id, device, key, text, status, created_at, expires_at)
  values ('C1','samsung','k9','secreto',  'pending', 1, 2);
select vella_private.purge_now();
do $$ begin
  if (select text from vella_private.queue where id='C1') is not null or (select status from vella_private.queue where id='C1') <> 'expired' then
    raise exception 'purge_now no borro el texto vencido'; end if;
end $$;

-- rotar/revocar: con otro hash el secreto anterior deja de servir
update vella_private.secret set hash = sha256(convert_to('secreto-nuevo','UTF8'));
set role anon;
select pg_temp.must_fail($q$select public.vella_get('secreto-ficticio-1','C1')$q$, 'FORBIDDEN');
select public.vella_get('secreto-nuevo','C1');
reset role;
\echo SQL: TODAS LAS COMPROBACIONES PASARON
