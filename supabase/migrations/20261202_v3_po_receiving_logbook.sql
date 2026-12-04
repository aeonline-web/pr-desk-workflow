-- PR Desk v3 workflow migration
-- Prerequisite: the original PR schema is already installed (pr_requests,
-- pr_items, profiles, app_role, and has_any_role). This file is a migration
-- artifact only; review and run it yourself in Supabase SQL Editor.
-- Do NOT run the v2 PR-item pricing migration for this workflow.

begin;

-- A purchase-order line owns its price and quantity. Allocations connect a
-- PO line to one or more approved PR items. Goods receipts reference allocations
-- so partial receipts can be recorded more than once without exceeding ordered qty.
create table public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_number text not null unique check (length(trim(po_number)) > 0),
  po_date date not null default current_date,
  supplier text not null check (length(trim(supplier)) > 0),
  expected_delivery_date date,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create index purchase_orders_po_date_idx on public.purchase_orders (po_date desc);

create table public.purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders(id) on delete restrict,
  line_no integer not null check (line_no > 0),
  description text not null check (length(trim(description)) > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  quantity numeric(14,3) not null check (quantity > 0),
  unit text not null check (length(trim(unit)) > 0),
  total_price numeric(16,2) generated always as (round(unit_price * quantity, 2)) stored,
  created_at timestamptz not null default now(),
  unique (po_id, line_no)
);

create index purchase_order_lines_po_id_idx on public.purchase_order_lines (po_id, line_no);

create table public.po_line_pr_items (
  id uuid primary key default gen_random_uuid(),
  po_line_id uuid not null references public.purchase_order_lines(id) on delete restrict,
  pr_item_id uuid not null references public.pr_items(id) on delete restrict,
  allocated_quantity numeric(14,3) not null check (allocated_quantity > 0),
  created_at timestamptz not null default now()
);

create index po_line_pr_items_line_idx on public.po_line_pr_items (po_line_id);
create index po_line_pr_items_pr_item_idx on public.po_line_pr_items (pr_item_id);

create table public.goods_receipts (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders(id) on delete restrict,
  receipt_date date not null default current_date,
  delivery_note text,
  notes text,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create index goods_receipts_po_date_idx on public.goods_receipts (po_id, receipt_date desc);

create table public.goods_receipt_items (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.goods_receipts(id) on delete restrict,
  po_line_pr_item_id uuid not null references public.po_line_pr_items(id) on delete restrict,
  received_quantity numeric(14,3) not null check (received_quantity > 0),
  note text,
  created_at timestamptz not null default now(),
  unique (receipt_id, po_line_pr_item_id)
);

create index goods_receipt_items_allocation_idx on public.goods_receipt_items (po_line_pr_item_id);

create table public.purchasing_audit_log (
  id bigint generated always as identity primary key,
  pr_id uuid references public.pr_requests(id) on delete set null,
  po_id uuid references public.purchase_orders(id) on delete set null,
  receipt_id uuid references public.goods_receipts(id) on delete set null,
  event_type text not null,
  note text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create index purchasing_audit_log_created_idx on public.purchasing_audit_log (created_at desc);
create index purchasing_audit_log_pr_idx on public.purchasing_audit_log (pr_id, created_at desc);

-- RLS: every signed-in account can read the shared register and purchasing trail.
-- Only REQUESTER / STAFF / ADMIN may create PRs, POs, and goods receipts through
-- the guarded RPCs; VIEWER remains read-only. Writes to purchasing tables are
-- intentionally not granted directly to browser clients.
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_lines enable row level security;
alter table public.po_line_pr_items enable row level security;
alter table public.goods_receipts enable row level security;
alter table public.goods_receipt_items enable row level security;
alter table public.purchasing_audit_log enable row level security;

create policy purchase_orders_select_authenticated
  on public.purchase_orders for select to authenticated
  using (auth.uid() is not null);
create policy purchase_order_lines_select_authenticated
  on public.purchase_order_lines for select to authenticated
  using (auth.uid() is not null);
create policy po_line_pr_items_select_authenticated
  on public.po_line_pr_items for select to authenticated
  using (auth.uid() is not null);
create policy goods_receipts_select_authenticated
  on public.goods_receipts for select to authenticated
  using (auth.uid() is not null);
create policy goods_receipt_items_select_authenticated
  on public.goods_receipt_items for select to authenticated
  using (auth.uid() is not null);
create policy purchasing_audit_log_select_authenticated
  on public.purchasing_audit_log for select to authenticated
  using (auth.uid() is not null);

grant select on public.purchase_orders, public.purchase_order_lines,
  public.po_line_pr_items, public.goods_receipts, public.goods_receipt_items,
  public.purchasing_audit_log to authenticated;

-- Compatibility view used by the App's Logbook tab. security_invoker ensures
-- the underlying audit table's RLS policy applies to the caller.
create view public.pr_logbook with (security_invoker = true) as
select id, pr_id, po_id, receipt_id, event_type, note, metadata, created_at, created_by
from public.purchasing_audit_log;

grant select on public.pr_logbook to authenticated;

-- Audit PR registration and later SAP No. changes, including edits from the
-- existing create_pr_with_items RPC.
create or replace function public.audit_pr_register_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.purchasing_audit_log (pr_id, event_type, note, metadata, created_by)
    values (new.id, 'PR_REGISTERED', 'ลงทะเบียน PR ที่อนุมัติแล้ว', jsonb_build_object('pr_number', new.pr_number), auth.uid());
  elsif new.sap_no is distinct from old.sap_no then
    insert into public.purchasing_audit_log (pr_id, event_type, note, metadata, created_by)
    values (
      new.id,
      case when new.sap_no is null then 'SAP_NO_CLEARED' else 'SAP_NO_SAVED' end,
      case when new.sap_no is null then 'ล้าง SAP No.' else 'บันทึก SAP No.' end,
      jsonb_build_object('pr_number', new.pr_number, 'old_sap_no', old.sap_no, 'sap_no', new.sap_no),
      auth.uid()
    );
  end if;
  return new;
end;
$$;

create trigger pr_requests_audit_register_insert
  after insert on public.pr_requests
  for each row execute function public.audit_pr_register_event();
create trigger pr_requests_audit_sap_update
  after update of sap_no on public.pr_requests
  for each row execute function public.audit_pr_register_event();

-- Create one PO header and its lines/allocation rows atomically.
-- p_items: [{"pr_item_id":"uuid","unit_price":10.00,"quantity":2,"unit":"EA"}]
create or replace function public.create_purchase_order_with_items(
  p_po_number text,
  p_po_date date,
  p_supplier text,
  p_expected_delivery_date date,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_po_id uuid;
  v_line_id uuid;
  v_item record;
  v_pr_item_id uuid;
  v_pr_id uuid;
  v_description text;
  v_sap_no text;
  v_line_no integer := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.has_any_role(array['REQUESTER', 'STAFF', 'ADMIN']::public.app_role[]) then
    raise exception 'Your role cannot create purchase orders';
  end if;
  if p_po_number is null or length(trim(p_po_number)) = 0 then raise exception 'PO Number is required'; end if;
  if p_supplier is null or length(trim(p_supplier)) = 0 then raise exception 'Supplier is required'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'PO lines must be a JSON array';
  end if;
  if jsonb_array_length(p_items) < 1 then
    raise exception 'At least one PO line is required';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as x(item)
    where nullif(trim(x.item ->> 'pr_item_id'), '') is null
       or nullif(trim(x.item ->> 'unit'), '') is null
       or coalesce(nullif(x.item ->> 'unit_price', '')::numeric, -1) < 0
       or coalesce(nullif(x.item ->> 'quantity', '')::numeric, 0) <= 0
  ) then raise exception 'Each PO line needs a PR item, non-negative unit price, positive quantity, and unit'; end if;

  insert into public.purchase_orders (po_number, po_date, supplier, expected_delivery_date, created_by)
  values (trim(p_po_number), coalesce(p_po_date, current_date), trim(p_supplier), p_expected_delivery_date, auth.uid())
  returning id into v_po_id;

  for v_item in
    select x.item, x.ordinality from jsonb_array_elements(p_items) with ordinality as x(item, ordinality)
  loop
    v_pr_item_id := (v_item.item ->> 'pr_item_id')::uuid;
    select i.pr_id, i.description, r.sap_no
      into v_pr_id, v_description, v_sap_no
      from public.pr_items i
      join public.pr_requests r on r.id = i.pr_id
      where i.id = v_pr_item_id;
    if not found then raise exception 'PR item not found: %', v_pr_item_id; end if;
    if nullif(trim(v_sap_no), '') is null then
      raise exception 'Save SAP No. for the selected PR before creating its PO';
    end if;

    v_line_no := v_line_no + 1;
    insert into public.purchase_order_lines (po_id, line_no, description, unit_price, quantity, unit)
    values (
      v_po_id,
      v_line_no,
      v_description,
      (v_item.item ->> 'unit_price')::numeric,
      (v_item.item ->> 'quantity')::numeric,
      trim(v_item.item ->> 'unit')
    ) returning id into v_line_id;

    insert into public.po_line_pr_items (po_line_id, pr_item_id, allocated_quantity)
    values (v_line_id, v_pr_item_id, (v_item.item ->> 'quantity')::numeric);

    insert into public.purchasing_audit_log (pr_id, po_id, event_type, note, metadata, created_by)
    values (
      v_pr_id, v_po_id, 'PURCHASE_ORDER_CREATED', 'บันทึก PO และผูกกับรายการ PR',
      jsonb_build_object('po_number', trim(p_po_number), 'line_no', v_line_no, 'pr_item_id', v_pr_item_id), auth.uid()
    );
  end loop;

  return v_po_id;
end;
$$;

-- Record receipt against allocation IDs. The PO row lock serializes competing
-- receipts and prevents the cumulative received quantity from exceeding ordered qty.
-- p_items: [{"allocation_id":"uuid","received_quantity":1,"note":"..."}]
create or replace function public.record_goods_receipt(
  p_po_id uuid,
  p_receipt_date date,
  p_delivery_note text,
  p_notes text,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_receipt_id uuid;
  v_item record;
  v_allocation_id uuid;
  v_quantity numeric(14,3);
  v_po_id uuid;
  v_pr_id uuid;
  v_ordered numeric(14,3);
  v_received numeric(14,3);
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.has_any_role(array['REQUESTER', 'STAFF', 'ADMIN']::public.app_role[]) then
    raise exception 'Your role cannot record goods receipts';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Receipt lines must be a JSON array';
  end if;
  if jsonb_array_length(p_items) < 1 then
    raise exception 'At least one receipt line is required';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as x(item)
    where nullif(trim(x.item ->> 'allocation_id'), '') is null
       or coalesce(nullif(x.item ->> 'received_quantity', '')::numeric, 0) <= 0
  ) then raise exception 'Each receipt line needs an allocation and positive received quantity'; end if;

  perform 1 from public.purchase_orders where id = p_po_id for update;
  if not found then raise exception 'Purchase order not found'; end if;

  insert into public.goods_receipts (po_id, receipt_date, delivery_note, notes, created_by)
  values (p_po_id, coalesce(p_receipt_date, current_date), nullif(trim(p_delivery_note), ''), nullif(trim(p_notes), ''), auth.uid())
  returning id into v_receipt_id;

  for v_item in select x.item from jsonb_array_elements(p_items) as x(item)
  loop
    v_allocation_id := (v_item.item ->> 'allocation_id')::uuid;
    v_quantity := (v_item.item ->> 'received_quantity')::numeric;

    select po.id, alloc.allocated_quantity, pr_item.pr_id
      into v_po_id, v_ordered, v_pr_id
      from public.po_line_pr_items alloc
      join public.purchase_order_lines line on line.id = alloc.po_line_id
      join public.purchase_orders po on po.id = line.po_id
      join public.pr_items pr_item on pr_item.id = alloc.pr_item_id
      where alloc.id = v_allocation_id;
    if not found or v_po_id is distinct from p_po_id then
      raise exception 'Receipt allocation does not belong to the selected PO';
    end if;

    select coalesce(sum(gri.received_quantity), 0) into v_received
      from public.goods_receipt_items gri
      where gri.po_line_pr_item_id = v_allocation_id;
    if v_received + v_quantity > v_ordered + 0.0001 then
      raise exception 'Received quantity exceeds the remaining ordered quantity';
    end if;

    insert into public.goods_receipt_items (receipt_id, po_line_pr_item_id, received_quantity, note)
    values (v_receipt_id, v_allocation_id, v_quantity, nullif(trim(v_item.item ->> 'note'), ''));

    insert into public.purchasing_audit_log (pr_id, po_id, receipt_id, event_type, note, metadata, created_by)
    values (
      v_pr_id, p_po_id, v_receipt_id, 'GOODS_RECEIPT_RECORDED', 'บันทึกรับของหรือรับรองงาน',
      jsonb_build_object('allocation_id', v_allocation_id, 'received_quantity', v_quantity, 'receipt_date', coalesce(p_receipt_date, current_date)), auth.uid()
    );
  end loop;

  return v_receipt_id;
end;
$$;

revoke all on function public.create_purchase_order_with_items(text, date, text, date, jsonb) from public, anon;
revoke all on function public.record_goods_receipt(uuid, date, text, text, jsonb) from public, anon;
grant execute on function public.create_purchase_order_with_items(text, date, text, date, jsonb) to authenticated;
grant execute on function public.record_goods_receipt(uuid, date, text, text, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
