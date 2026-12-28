-- Alfie: Two-person household meal planner schema
-- Read-only for anon (GitHub Pages UI); mutations via MCP Edge Function (service_role)

create extension if not exists pgcrypto;

-- Shared updated_at trigger function
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Household Members
create table if not exists public.household_members (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  role text not null default 'member',
  office_days text[] not null default '{}',
  dietary_notes text,
  excluded_ingredients text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_household_members_updated_at
  before update on public.household_members
  for each row execute function public.set_updated_at();

-- 2. Household Rules (dynamic, managed by Muse via MCP)
create table if not exists public.household_rules (
  id uuid primary key default gen_random_uuid(),
  rule_key text not null unique,
  title text not null,
  category text not null default 'general',
  description text not null,
  config jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_household_rules_updated_at
  before update on public.household_rules
  for each row execute function public.set_updated_at();

-- 3. Daily Check-ins (9 AM check-in & suggest-then-approve state)
create table if not exists public.daily_checkins (
  id uuid primary key default gen_random_uuid(),
  checkin_date date not null unique,
  status text not null default 'pending' check (status in ('pending', 'suggested', 'approved', 'completed')),
  who_is_eating jsonb not null default '{}'::jsonb,
  summary text,
  approved_at timestamptz,
  approved_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_daily_checkins_updated_at
  before update on public.daily_checkins
  for each row execute function public.set_updated_at();

-- 4. Recipes
create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  meal_types text[] not null default '{}',
  is_veg boolean not null default true,
  ingredients jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  prep_time_mins int,
  default_servings int not null default 2,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_recipes_updated_at
  before update on public.recipes
  for each row execute function public.set_updated_at();

-- 5. Week Board
create table if not exists public.week_board (
  id uuid primary key default gen_random_uuid(),
  plan_date date not null,
  meal_slot text not null check (meal_slot in ('breakfast', 'lunch', 'dinner', 'snack')),
  title text not null,
  recipe_id uuid references public.recipes(id) on delete set null,
  who_eating text[] not null default '{}',
  cook_assigned text,
  source_type text not null default 'fresh' check (source_type in ('fresh', 'leftover', 'rotation', 'no_cook', 'eat_out')),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'cooked', 'skipped')),
  is_veg boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (plan_date, meal_slot)
);

create index if not exists idx_week_board_plan_date on public.week_board (plan_date);

create trigger trg_week_board_updated_at
  before update on public.week_board
  for each row execute function public.set_updated_at();

-- 6. Leftovers
create table if not exists public.leftovers (
  id uuid primary key default gen_random_uuid(),
  dish_name text not null,
  portions numeric(4,1) not null default 1,
  cooked_date date not null default current_date,
  expires_on date,
  is_veg boolean not null default true,
  storage text not null default 'fridge' check (storage in ('fridge', 'freezer')),
  status text not null default 'available' check (status in ('available', 'reserved', 'consumed', 'discarded')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_leftovers_status on public.leftovers (status);

create trigger trg_leftovers_updated_at
  before update on public.leftovers
  for each row execute function public.set_updated_at();

-- 7. Pantry (Confirmed Stock)
create table if not exists public.pantry (
  id uuid primary key default gen_random_uuid(),
  item_name text not null unique,
  category text not null default 'staples',
  quantity text,
  stock_status text not null default 'confirmed' check (stock_status in ('confirmed', 'low', 'out', 'unconfirmed')),
  last_confirmed_at timestamptz not null default now(),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_pantry_updated_at
  before update on public.pantry
  for each row execute function public.set_updated_at();

-- 8. Groceries (3-day ordering rule)
create table if not exists public.groceries (
  id uuid primary key default gen_random_uuid(),
  item_name text not null,
  quantity text,
  category text not null default 'produce',
  needed_by date,
  status text not null default 'needed' check (status in ('needed', 'ordered', 'delivered', 'cancelled')),
  linked_meal_date date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_groceries_status_needed_by on public.groceries (status, needed_by);

create trigger trg_groceries_updated_at
  before update on public.groceries
  for each row execute function public.set_updated_at();

-- Enable Row Level Security (read-only for anon & authenticated)
alter table public.household_members enable row level security;
alter table public.household_rules enable row level security;
alter table public.daily_checkins enable row level security;
alter table public.recipes enable row level security;
alter table public.week_board enable row level security;
alter table public.leftovers enable row level security;
alter table public.pantry enable row level security;
alter table public.groceries enable row level security;

create policy "Read household_members" on public.household_members for select to anon, authenticated using (true);
create policy "Read household_rules" on public.household_rules for select to anon, authenticated using (true);
create policy "Read daily_checkins" on public.daily_checkins for select to anon, authenticated using (true);
create policy "Read recipes" on public.recipes for select to anon, authenticated using (true);
create policy "Read week_board" on public.week_board for select to anon, authenticated using (true);
create policy "Read leftovers" on public.leftovers for select to anon, authenticated using (true);
create policy "Read pantry" on public.pantry for select to anon, authenticated using (true);
create policy "Read groceries" on public.groceries for select to anon, authenticated using (true);

-- Enable Realtime on all tables for passive dashboard updates
alter publication supabase_realtime add table public.household_members;
alter publication supabase_realtime add table public.household_rules;
alter publication supabase_realtime add table public.daily_checkins;
alter publication supabase_realtime add table public.recipes;
alter publication supabase_realtime add table public.week_board;
alter publication supabase_realtime add table public.leftovers;
alter publication supabase_realtime add table public.pantry;
alter publication supabase_realtime add table public.groceries;
