-- MausCloud private cloud control plane schema
-- Run this in the Supabase SQL editor (Dashboard → SQL → New query).

-- Enable UUID helpers
create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- cloud_resources: logical resources owned by a user (workers, storage, etc.)
-- ---------------------------------------------------------------------------
create table if not exists public.cloud_resources (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  resource_type text not null check (char_length(resource_type) between 1 and 64),
  config jsonb not null default '{}'::jsonb,
  status text not null default 'ready' check (status in ('pending', 'ready', 'error', 'stopped')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists cloud_resources_owner_id_idx
  on public.cloud_resources (owner_id);

-- ---------------------------------------------------------------------------
-- cloud_servers: registered compute nodes (VPS, home server, Render worker)
-- ---------------------------------------------------------------------------
create table if not exists public.cloud_servers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  host text,                          -- public hostname or IP (optional until claimed)
  public_url text,                    -- e.g. https://cloud.example.com
  region text,
  status text not null default 'pairing' check (status in ('pairing', 'online', 'offline', 'error', 'retired')),
  capabilities jsonb not null default '[]'::jsonb,  -- e.g. ["agent", "desktop", "browser"]
  last_seen_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists cloud_servers_owner_id_idx
  on public.cloud_servers (owner_id);

-- ---------------------------------------------------------------------------
-- pairing_codes: one-time codes for phone / desktop "Connect a computer"
-- Format compatible with UI: XXXX-XXXX-XXXX (12 alphanumerics)
-- ---------------------------------------------------------------------------
create table if not exists public.pairing_codes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  server_id uuid references public.cloud_servers (id) on delete set null,
  code text not null unique,          -- e.g. AB12-CD34-EF56
  pairing_link text,                  -- full URL if known
  purpose text not null default 'connect_computer'
    check (purpose in ('connect_computer', 'agent', 'admin')),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by_device text,
  created_at timestamptz not null default now()
);

create index if not exists pairing_codes_code_idx
  on public.pairing_codes (code);
create index if not exists pairing_codes_owner_id_idx
  on public.pairing_codes (owner_id);

-- ---------------------------------------------------------------------------
-- agent_credentials: generated API keys / tokens for agents (OpenMausBot etc.)
-- Store only a hash of the secret; return plaintext once at creation time.
-- ---------------------------------------------------------------------------
create table if not exists public.agent_credentials (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  server_id uuid references public.cloud_servers (id) on delete cascade,
  name text not null,
  key_prefix text not null,           -- first 8 chars for display, e.g. mc_live_
  key_hash text not null,             -- sha256 of full secret
  scopes jsonb not null default '["agent.run"]'::jsonb,
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists agent_credentials_owner_id_idx
  on public.agent_credentials (owner_id);
create index if not exists agent_credentials_key_prefix_idx
  on public.agent_credentials (key_prefix);

-- ---------------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists cloud_resources_set_updated_at on public.cloud_resources;
create trigger cloud_resources_set_updated_at
  before update on public.cloud_resources
  for each row execute function public.set_updated_at();

drop trigger if exists cloud_servers_set_updated_at on public.cloud_servers;
create trigger cloud_servers_set_updated_at
  before update on public.cloud_servers
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.cloud_resources enable row level security;
alter table public.cloud_servers enable row level security;
alter table public.pairing_codes enable row level security;
alter table public.agent_credentials enable row level security;

-- cloud_resources
drop policy if exists "Owners manage their resources" on public.cloud_resources;
create policy "Owners manage their resources"
  on public.cloud_resources
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- cloud_servers
drop policy if exists "Owners manage their servers" on public.cloud_servers;
create policy "Owners manage their servers"
  on public.cloud_servers
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- pairing_codes
drop policy if exists "Owners manage their pairing codes" on public.pairing_codes;
create policy "Owners manage their pairing codes"
  on public.pairing_codes
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- agent_credentials
drop policy if exists "Owners manage their credentials" on public.agent_credentials;
create policy "Owners manage their credentials"
  on public.agent_credentials
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);
