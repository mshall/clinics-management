-- Shared provider host stores (@kiorex/engines PROVIDER_STORE_DDL). Additive; used only when a provider flag is ON. RLS block not applied: every store query is already scoped by org_id.

create table if not exists provider_audit (
  id bigserial primary key, org_id text not null, direction text not null, family text not null, adapter_id text not null, mode text not null, provenance text not null,
  operation text not null, outcome text not null, error_code text, http_status int, attempts int, duration_ms int, idempotency_key text, correlation_id text, vendor_ref text,
  at timestamptz not null default now()
);
create index if not exists provider_audit_org on provider_audit (org_id, at desc);
create table if not exists provider_idempotency (
  org_id text not null, family text not null, adapter_id text not null, key_hash text not null, state text not null, vendor_ref text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (org_id, family, adapter_id, key_hash)
);
create table if not exists provider_webhook_receipt (
  org_id text not null, family text not null, adapter_id text not null, event_hash text not null, at timestamptz not null default now(),
  primary key (org_id, family, adapter_id, event_hash)
);
create table if not exists provider_settings (
  org_id text not null, family text not null, mode text not null check (mode in ('simulated','sandbox','live')), adapter text not null default '',
  settings jsonb not null default '{}', updated_by text not null, updated_at timestamptz not null default now(),
  primary key (org_id, family)
);

