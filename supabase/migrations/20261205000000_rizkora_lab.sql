-- ════════════════════════════════════════════════════════════════
-- Rizkora Lab — esquema de base de datos (Supabase / PostgreSQL)
-- ════════════════════════════════════════════════════════════════
-- Principios:
--   · Ninguna tabla es accesible desde el navegador. RLS activo y sin
--     políticas: solo la función "lab" (service role) lee y escribe.
--   · Los códigos OTP y los tokens se guardan como HMAC, nunca en claro.
--   · Las IP se guardan como HMAC (sirven para limitar abuso, no para identificar).
--   · Un número de WhatsApp verificado solo puede pertenecer a un registro.

create extension if not exists pgcrypto;

-- ── Personas registradas ────────────────────────────────────────
create table if not exists public.lab_users (
  id                   uuid primary key default gen_random_uuid(),
  nombre               text not null check (char_length(nombre) between 2 and 120),
  email                text not null check (char_length(email) between 5 and 254),
  fecha_nacimiento     date not null,
  estado               text not null default 'pendiente' check (estado in ('pendiente', 'verificado')),
  phone_e164           text check (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  phone_verified_at    timestamptz,
  pending_token_hash   text,
  pending_expires_at   timestamptz,
  session_token_hash   text,
  session_expires_at   timestamptz,
  origen               jsonb not null default '{}'::jsonb,
  ip_hash              text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  last_seen_at         timestamptz
);

-- Evita registros duplicados por número de WhatsApp verificado
create unique index if not exists lab_users_phone_verificado_uq
  on public.lab_users (phone_e164) where phone_verified_at is not null;
create unique index if not exists lab_users_pending_token_uq on public.lab_users (pending_token_hash) where pending_token_hash is not null;
create unique index if not exists lab_users_session_token_uq on public.lab_users (session_token_hash) where session_token_hash is not null;
create index if not exists lab_users_email_idx on public.lab_users (lower(email));
create index if not exists lab_users_ip_created_idx on public.lab_users (ip_hash, created_at desc);

-- ── Consentimientos (bitácora inmutable) ─────────────────────────
create table if not exists public.lab_consents (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references public.lab_users(id) on delete cascade,
  tipo           text not null check (tipo in ('aviso_privacidad', 'comunicaciones_comerciales')),
  otorgado       boolean not null,
  aviso_version  text not null,
  ip_hash        text,
  user_agent     text,
  created_at     timestamptz not null default now()
);
create index if not exists lab_consents_user_idx on public.lab_consents (user_id, tipo, created_at desc);

-- Vista práctica: último estado de cada consentimiento por persona
create or replace view public.lab_consent_actual
with (security_invoker = true) as
select distinct on (user_id, tipo) user_id, tipo, otorgado, aviso_version, created_at
from public.lab_consents
order by user_id, tipo, created_at desc;

-- ── Códigos OTP ─────────────────────────────────────────────────
create table if not exists public.lab_otp (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.lab_users(id) on delete cascade,
  phone_e164      text not null,
  code_hash       text not null,
  expires_at      timestamptz not null,
  attempts        int not null default 0,
  max_attempts    int not null default 5,
  consumed_at     timestamptz,
  invalidated_at  timestamptz,
  ip_hash         text,
  provider_msg_id text,
  created_at      timestamptz not null default now()
);
create index if not exists lab_otp_user_idx  on public.lab_otp (user_id, created_at desc);
create index if not exists lab_otp_phone_idx on public.lab_otp (phone_e164, created_at desc);
create index if not exists lab_otp_ip_idx    on public.lab_otp (ip_hash, created_at desc);
create index if not exists lab_otp_day_idx   on public.lab_otp (created_at);

-- ── Avance del recorrido ────────────────────────────────────────
create table if not exists public.lab_progress (
  user_id        uuid not null references public.lab_users(id) on delete cascade,
  herramienta    text not null check (herramienta ~ '^[a-z0-9-]{2,60}$'),
  abierta_at     timestamptz,
  veces_abierta  int not null default 0,
  completada_at  timestamptz,
  updated_at     timestamptz not null default now(),
  primary key (user_id, herramienta)
);

-- ── Seguridad: sin acceso desde el navegador ────────────────────
alter table public.lab_users    enable row level security;
alter table public.lab_consents enable row level security;
alter table public.lab_otp      enable row level security;
alter table public.lab_progress enable row level security;
revoke all on public.lab_users, public.lab_consents, public.lab_otp, public.lab_progress, public.lab_consent_actual
  from anon, authenticated;
grant select, insert, update, delete on public.lab_users, public.lab_consents, public.lab_otp, public.lab_progress
  to service_role;
grant select on public.lab_consent_actual to service_role;

-- ── Funciones atómicas usadas por la función "lab" ──────────────

-- Cuenta un intento de validación de forma atómica (evita carreras).
-- Devuelve fila solo si el código sigue activo y no agotó intentos.
create or replace function public.lab_otp_intento(p_otp_id uuid)
returns table (code_hash text, attempts int, max_attempts int, expires_at timestamptz)
language sql
security definer
set search_path = public
as $$
  update public.lab_otp o
     set attempts = o.attempts + 1
   where o.id = p_otp_id
     and o.consumed_at is null
     and o.invalidated_at is null
     and o.attempts < o.max_attempts
  returning o.code_hash, o.attempts, o.max_attempts, o.expires_at;
$$;

-- Registra apertura / completado de una herramienta
create or replace function public.lab_registrar_progreso(p_user uuid, p_herramienta text, p_evento text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_evento = 'abierta' then
    insert into public.lab_progress (user_id, herramienta, abierta_at, veces_abierta)
    values (p_user, p_herramienta, now(), 1)
    on conflict (user_id, herramienta)
    do update set abierta_at = now(), veces_abierta = lab_progress.veces_abierta + 1, updated_at = now();
  elsif p_evento = 'completada' then
    insert into public.lab_progress (user_id, herramienta, completada_at)
    values (p_user, p_herramienta, now())
    on conflict (user_id, herramienta)
    do update set completada_at = coalesce(lab_progress.completada_at, now()), updated_at = now();
  elsif p_evento = 'pendiente' then
    update public.lab_progress set completada_at = null, updated_at = now()
     where user_id = p_user and herramienta = p_herramienta;
  else
    raise exception 'evento no válido: %', p_evento;
  end if;
end;
$$;

-- Limpieza: registros que nunca verificaron su WhatsApp y códigos viejos
create or replace function public.lab_limpieza()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.lab_otp   where created_at < now() - interval '30 days';
  delete from public.lab_users where estado = 'pendiente' and created_at < now() - interval '30 days';
$$;

revoke all on function public.lab_otp_intento(uuid), public.lab_registrar_progreso(uuid, text, text), public.lab_limpieza()
  from public, anon, authenticated;
grant execute on function public.lab_otp_intento(uuid), public.lab_registrar_progreso(uuid, text, text), public.lab_limpieza()
  to service_role;

-- updated_at automático
create or replace function public.lab_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end; $$;
drop trigger if exists lab_users_touch on public.lab_users;
create trigger lab_users_touch before update on public.lab_users for each row execute function public.lab_touch();

-- Opcional: programar la limpieza diaria (requiere la extensión pg_cron en Supabase → Database → Extensions)
-- select cron.schedule('rizkora-lab-limpieza', '15 9 * * *', $$select public.lab_limpieza();$$);
