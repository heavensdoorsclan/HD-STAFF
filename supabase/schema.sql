
-- HEAVEN'S DOORS - BASE DE DATOS
-- Ejecutar en Supabase > SQL Editor

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role text not null default 'admin'
    check (role in ('founder','admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  display_name text not null,
  roblox_name text,
  whatsapp_name text,
  discord_name text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.activity_reports (
  id uuid primary key default gen_random_uuid(),
  activity_name text not null,
  activity_date date not null,
  games text[] not null default '{}',
  observations text,
  submitted_by uuid not null references public.profiles(id),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected')),
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.report_participants (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.activity_reports(id) on delete cascade,
  member_id uuid not null references public.members(id),
  proposed_points integer not null default 15
    check (proposed_points >= 0),
  unique(report_id, member_id)
);

create table if not exists public.absence_notices (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles(id),
  start_date date not null,
  end_date date not null,
  reason text not null,
  availability text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table if not exists public.report_evidence (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.activity_reports(id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.points_ledger (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.activity_reports(id),
  member_id uuid not null references public.members(id),
  month_key text not null,
  points integer not null,
  created_at timestamptz not null default now(),
  unique(report_id, member_id)
);

-- Verificar si el usuario es la fundadora
create or replace function public.is_founder()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists(
    select 1 from public.profiles
    where id = auth.uid() and role = 'founder'
  );
$$;

-- Crear perfil automáticamente al registrarse
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.profiles(id, display_name, role)
  values(
    new.id,
    coalesce(
      new.raw_user_meta_data->>'display_name',
      split_part(new.email,'@',1)
    ),
    'admin'
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;

create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Sumar puntos cuando la fundadora aprueba una actividad
create or replace function public.approve_activity_report()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.status = 'approved'
     and old.status <> 'approved' then

    if not public.is_founder() then
      raise exception 'Solo la fundadora puede aprobar reportes';
    end if;

    insert into public.points_ledger(
      report_id, member_id, month_key, points
    )
    select
      new.id,
      rp.member_id,
      to_char(new.activity_date, 'YYYY-MM'),
      rp.proposed_points
    from public.report_participants rp
    where rp.report_id = new.id
    on conflict (report_id, member_id) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists add_points_after_approval
on public.activity_reports;

create trigger add_points_after_approval
after update of status on public.activity_reports
for each row execute procedure public.approve_activity_report();

-- Historial mensual de puntos
create or replace view public.monthly_points as
select
  member_id,
  month_key,
  sum(points)::integer as points
from public.points_ledger
group by member_id, month_key;

-- Seguridad de las tablas
alter table public.profiles enable row level security;
alter table public.members enable row level security;
alter table public.activity_reports enable row level security;
alter table public.report_participants enable row level security;
alter table public.report_evidence enable row level security;
alter table public.absence_notices enable row level security;
alter table public.points_ledger enable row level security;

-- Perfiles
create policy "profiles read own or founder"
on public.profiles for select to authenticated
using (id = auth.uid() or public.is_founder());

create policy "profiles update own or founder"
on public.profiles for update to authenticated
using (id = auth.uid() or public.is_founder())
with check (
  (id = auth.uid() and role = 'admin')
  or public.is_founder()
);

-- Integrantes
create policy "members visible to signed in"
on public.members for select to authenticated
using (true);

create policy "founder manages members"
on public.members for all to authenticated
using (public.is_founder())
with check (public.is_founder());

-- Reportes
create policy "reports read own or founder"
on public.activity_reports for select to authenticated
using (submitted_by = auth.uid() or public.is_founder());

create policy "admins create own reports"
on public.activity_reports for insert to authenticated
with check (
  submitted_by = auth.uid() and status = 'pending'
);

create policy "founder reviews reports"
on public.activity_reports for update to authenticated
using (public.is_founder())
with check (public.is_founder());

-- Participantes
create policy "participants read with report access"
on public.report_participants for select to authenticated
using (
  exists(
    select 1 from public.activity_reports r
    where r.id = report_id
    and (r.submitted_by = auth.uid() or public.is_founder())
  )
);

create policy "report owner adds participants"
on public.report_participants for insert to authenticated
with check (
  exists(
    select 1 from public.activity_reports r
    where r.id = report_id
    and r.submitted_by = auth.uid()
    and r.status = 'pending'
  )
);

-- Evidencias
create policy "evidence read with report access"
on public.report_evidence for select to authenticated
using (
  exists(
    select 1 from public.activity_reports r
    where r.id = report_id
    and (r.submitted_by = auth.uid() or public.is_founder())
  )
);

create policy "report owner adds evidence"
on public.report_evidence for insert to authenticated
with check (
  exists(
    select 1 from public.activity_reports r
    where r.id = report_id
    and r.submitted_by = auth.uid()
    and r.status = 'pending'
  )
);

-- Historial de puntos
create policy "ledger visible to signed in"
on public.points_ledger for select to authenticated
using (true);

grant select on public.monthly_points to authenticated;

-- Almacenamiento de evidencias
insert into storage.buckets(
  id, name, public, file_size_limit, allowed_mime_types
)
values(
  'activity-evidence',
  'activity-evidence',
  false,
  5242880,
  array['image/jpeg','image/png','image/webp']
)
on conflict (id) do nothing;

create policy "admins upload evidence"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'activity-evidence'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "signed in read evidence"
on storage.objects for select to authenticated
using (bucket_id = 'activity-evidence');

-- Avisos de ausencia
create policy "admins read own absence notices or founder"
on public.absence_notices for select to authenticated
using (admin_id = auth.uid() or public.is_founder());

create policy "admins submit own absence notices"
on public.absence_notices for insert to authenticated
with check (admin_id = auth.uid());

-- Actualizar nombre del perfil sin cambiar el rol
create policy "admins update own profile name"
on public.profiles for update to authenticated
using (id = auth.uid())
with check (
  id = auth.uid()
  and role = (
    select p.role from public.profiles p
    where p.id = auth.uid()
  )
);
