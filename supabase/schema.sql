-- ============================================================
-- Monitor de inversiones · esquema base
-- Ejecutar en Supabase -> SQL Editor. Se puede correr más de una vez.
-- ============================================================

-- 1) COMPRAS ---------------------------------------------------
create table if not exists public.compras (
  id                 bigint generated always as identity primary key,
  fecha              date          not null default current_date,
  ticker             text          not null
                       check (ticker ~ '^[A-Z0-9.-]{1,10}$'),   -- MAYÚSCULAS (Yahoo: BRK-B)
  nombre             text,
  sector             text,
  monto_usd          numeric(14,4) not null check (monto_usd > 0),
  precio_compra_usd  numeric(14,4) not null check (precio_compra_usd > 0),
  tc_compra_mxn      numeric(10,4) not null check (tc_compra_mxn > 0), -- el TC que GBM te aplicó
  created_at         timestamptz   not null default now()
);

create index if not exists compras_ticker_idx on public.compras (ticker);

-- 2) ALERTAS_LOG (anti-spam) -----------------------------------
create table if not exists public.alertas_log (
  id           bigint generated always as identity primary key,
  fecha        timestamptz not null default now(),
  dia          date        not null
                 default ((now() at time zone 'America/New_York')::date),  -- día bursátil
  ticker       text        not null,
  tipo_alerta  text        not null,
  mensaje      text        not null
);

-- Garantía a nivel BD: una misma alerta no se registra dos veces el mismo día
create unique index if not exists alertas_log_unica_por_dia
  on public.alertas_log (ticker, tipo_alerta, dia);

create index if not exists alertas_log_fecha_idx
  on public.alertas_log (fecha desc);

-- 3) SEGURIDAD (RLS) -------------------------------------------
-- El worker usa la llave secreta (se salta RLS).
-- El frontend usará Supabase Auth: solo usuarios autenticados.
alter table public.compras     enable row level security;
alter table public.alertas_log enable row level security;

drop policy if exists "compras_autenticado_todo" on public.compras;
create policy "compras_autenticado_todo" on public.compras
  for all to authenticated using (true) with check (true);

drop policy if exists "alertas_autenticado_lectura" on public.alertas_log;
create policy "alertas_autenticado_lectura" on public.alertas_log
  for select to authenticated using (true);

-- 4) REALTIME (portafolio y alertas "en vivo" en el frontend) ---
do $$ begin
  alter publication supabase_realtime add table public.compras;
exception when duplicate_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.alertas_log;
exception when duplicate_object then null; end $$;

-- 5) EJEMPLO (descomenta y usa los datos REALES de tu confirmación de GBM)
-- insert into public.compras
--   (fecha, ticker, nombre, sector, monto_usd, precio_compra_usd, tc_compra_mxn)
-- values
--   ('AAAA-MM-DD', 'V',   'Visa Inc.',            'Financial Services', 5, <precio_real>, <tc_real>),
--   ('AAAA-MM-DD', 'MA',  'Mastercard Inc.',      'Financial Services', 5, <precio_real>, <tc_real>),
--   ('AAAA-MM-DD', 'JPM', 'JPMorgan Chase & Co.', 'Financial Services', 5, <precio_real>, <tc_real>);
