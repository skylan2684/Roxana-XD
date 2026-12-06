-- Cola Roxy -> Vella. NO aplicada en ningún proyecto. Revisar antes de ejecutar.
create table if not exists public.vella_queue (
  id text primary key,
  device text not null,
  key text not null,
  text text,
  answer text,
  status text not null check (status in ('pending','claimed','answered','delivered','expired')),
  created_at bigint not null,
  expires_at bigint not null,
  claimed_until bigint not null default 0,
  unique (device, key)
);
-- Sin políticas: solo la clave de servicio (del servidor) puede leer o escribir. Nunca la clave del teléfono.
alter table public.vella_queue enable row level security;
revoke all on public.vella_queue from anon, authenticated;
