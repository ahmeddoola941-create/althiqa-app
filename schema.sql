-- ============================================================
-- الثقة لتكنولوجيا التسليك — قاعدة البيانات (Supabase مجاني)
-- شغّل الملف ده مرة واحدة في Supabase: SQL Editor ثم Run
-- ============================================================

create extension if not exists pgcrypto;

-- العملاء
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  chat_token uuid not null unique default gen_random_uuid(),
  name text default '',
  phone text default '',
  area text default '',
  lat double precision,
  lng double precision,
  problem_location text default '',
  cause text default 'unknown',          -- grease / cement / other / unknown
  problem_details text default '',
  preferred_time text default '',
  status text default 'collecting',
  price_status text default 'none',      -- none / awaiting / approved
  quoted_price integer,
  source text default 'smart_chat',
  notes text default '',
  created_at timestamptz default now()
);

-- رسائل الشات
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers(id) on delete cascade,
  sender text not null,                  -- customer / bot / manager
  body text not null,
  created_at timestamptz default now()
);

-- طلبات موافقة السعر
create table if not exists public.price_requests (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers(id) on delete cascade,
  suggested_price integer,
  approved_price integer,
  status text default 'pending',         -- pending / approved / rejected
  created_at timestamptz default now()
);

-- الزيارات والدفع
create table if not exists public.visits (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers(id) on delete cascade,
  scheduled_date date,
  scheduled_time text default '',
  agreed_price integer,
  collected_amount integer,
  payment_method text default 'none',    -- none / cash / etisalat / vodafone
  status text default 'booked',          -- booked / done / cancelled / no_solution
  assignee text default '',
  outcome_notes text default '',
  created_at timestamptz default now()
);

-- مهام المدير
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  done boolean default false,
  due_date date,
  customer_id uuid references public.customers(id) on delete set null,
  created_at timestamptz default now()
);

-- التنبيهات
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  type text default 'info',
  title text not null,
  body text default '',
  customer_id uuid references public.customers(id) on delete cascade,
  is_read boolean default false,
  created_at timestamptz default now()
);

-- دفتر الأسعار اللي البوت بيتعلم منه
create table if not exists public.price_rules (
  id uuid primary key default gen_random_uuid(),
  area_pattern text not null,            -- اسم المنطقة أو * لكل المناطق
  cause text not null,
  price integer not null,
  approvals_count integer default 0,
  active boolean default true,
  created_at timestamptz default now(),
  unique (area_pattern, cause)
);

-- الإعدادات (صف واحد)
create table if not exists public.settings (
  id integer primary key,
  data jsonb not null default '{}'::jsonb
);
insert into public.settings (id, data) values (1, '{}'::jsonb)
on conflict (id) do nothing;

-- ============================================================
-- الحماية RLS ببساطة:
-- العميل (من غير تسجيل دخول): يقدر يضيف نفسه ورسائله وطلب سعر وتنبيه بس،
-- ومش يقدر يقرأ بيانات أي عميل تاني ولا يعدل أسعار.
-- المدير (مسجل دخول بإيميله): يقدر يقرأ ويعدل كل حاجة.
-- العميل بيقرأ محادثته هو بس عن طريق دالة get_my_chat بالتوكن السري بتاعه.
-- ============================================================
alter table public.customers      enable row level security;
alter table public.messages       enable row level security;
alter table public.price_requests enable row level security;
alter table public.visits         enable row level security;
alter table public.tasks          enable row level security;
alter table public.notifications  enable row level security;
alter table public.price_rules    enable row level security;
alter table public.settings       enable row level security;

-- العميل: إضافة فقط
drop policy if exists "anon insert customers" on public.customers;
create policy "anon insert customers" on public.customers
  for insert to anon with check (true);

drop policy if exists "anon insert messages" on public.messages;
create policy "anon insert messages" on public.messages
  for insert to anon with check (sender in ('customer','bot'));

drop policy if exists "anon insert price_requests" on public.price_requests;
create policy "anon insert price_requests" on public.price_requests
  for insert to anon with check (status = 'pending');

drop policy if exists "anon insert notifications" on public.notifications;
create policy "anon insert notifications" on public.notifications
  for insert to anon with check (true);

-- المدير المسجل: كل الصلاحيات على كل الجداول
do $$
declare t text;
begin
  foreach t in array array['customers','messages','price_requests','visits',
                           'tasks','notifications','price_rules','settings']
  loop
    execute format('drop policy if exists "manager full %s" on public.%I', t, t);
    execute format('create policy "manager full %s" on public.%I
                    for all to authenticated using (true) with check (true)', t, t);
  end loop;
end $$;

-- العميل يقرأ محادثته هو بس بالتوكن
create or replace function public.get_my_chat(p_token uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'customer', (select to_jsonb(c) from public.customers c where c.chat_token = p_token),
    'messages', coalesce((select jsonb_agg(to_jsonb(m) order by m.created_at)
                          from public.messages m
                          join public.customers c on c.id = m.customer_id
                          where c.chat_token = p_token), '[]'::jsonb)
  );
$$;

-- العميل يحدّث بياناته هو بس بالتوكن (ومش يقدر يغير السعر أو الحالة المعتمدة)
create or replace function public.update_my_customer(p_token uuid, p_data jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.customers set
    name = coalesce(p_data->>'name', name),
    phone = coalesce(p_data->>'phone', phone),
    area = coalesce(p_data->>'area', area),
    lat = coalesce((p_data->>'lat')::double precision, lat),
    lng = coalesce((p_data->>'lng')::double precision, lng),
    problem_location = coalesce(p_data->>'problem_location', problem_location),
    cause = coalesce(p_data->>'cause', cause),
    problem_details = coalesce(p_data->>'problem_details', problem_details),
    preferred_time = coalesce(p_data->>'preferred_time', preferred_time),
    status = case when status in ('priced','booked','paid') then status
                  else coalesce(p_data->>'status', status) end,
    price_status = case when price_status = 'approved' then price_status
                        else coalesce(p_data->>'price_status', price_status) end
  where chat_token = p_token;
end;
$$;

grant execute on function public.get_my_chat(uuid) to anon, authenticated;
grant execute on function public.update_my_customer(uuid, jsonb) to anon, authenticated;
