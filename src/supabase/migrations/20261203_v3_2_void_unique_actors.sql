-- PR Desk v3.2 migration
-- Prerequisites: original PR schema, v3 (20261202_v3_po_receiving_logbook.sql)
-- and v3.1 (20261202_v3_1_cancel_pr.sql). Review and run it yourself in the
-- Supabase SQL Editor; nothing here is applied automatically.
--
-- What this adds:
--   1. A PR item can be on at most one PO line (unique index) and cannot be
--      put on a PO once its PR is closed/cancelled (guard trigger). The guard
--      also locks the PR row, so it serialises against cancel_pr.
--   2. void_purchase_order  - remove a mistaken PO (only if it has no receipts).
--   3. void_goods_receipt   - remove a mistaken goods receipt.
--      Both write a snapshot to purchasing_audit_log before deleting.
--   4. list_actor_names     - lets the Logbook show who did what instead of a UID.
--
-- BEHAVIOUR CHANGE: one PR item can no longer be split across several POs.
-- If you relied on that, do not run section 1.

begin;

-- 1a. Preflight: refuse to continue if existing data already has duplicates.
do $$
begin
  if exists (
    select 1 from public.po_line_pr_items group by pr_item_id having count(*) > 1
  ) then
    raise exception 'Some PR items are already linked to more than one PO line. Review them first: select pr_item_id, count(*) from public.po_line_pr_items group by 1 having count(*) > 1;';
  end if;
end $$;

create unique index if not exists po_line_pr_items_pr_item_unique
  on public.po_line_pr_items (pr_item_id);

-- 1b. Guard: no PO allocation for a closed/cancelled PR.
create or replace function public.guard_po_allocation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_closed timestamptz;
begin
  select r.closed_at
    into v_closed
    from public.pr_items i
    join public.pr_requests r on r.id = i.pr_id
    where i.id = new.pr_item_id
    for update of r;
  if v_closed is not null then
    raise exception 'Cannot create a PO for a closed or cancelled PR';
  end if;
  return new;
end;
$$;

drop trigger if exists po_line_pr_items_guard on public.po_line_pr_items;
create trigger po_line_pr_items_guard
  before insert on public.po_line_pr_items
  for each row execute function public.guard_po_allocation();

-- 2. Void a purchase order (only while it has no goods receipts).
create or replace function public.void_purchase_order(p_po_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_created_by uuid;
  v_po_number text;
  v_supplier text;
  v_lines jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.has_any_role(array['REQUESTER', 'STAFF', 'ADMIN']::public.app_role[]) then
    raise exception 'Your role cannot void purchase orders';
  end if;

  select po.created_by, po.po_number, po.supplier
    into v_created_by, v_po_number, v_supplier
    from public.purchase_orders po
    where po.id = p_po_id
    for update;
  if not found then raise exception 'Purchase order not found'; end if;

  if v_created_by is distinct from auth.uid()
     and not public.has_any_role(array['STAFF', 'ADMIN']::public.app_role[]) then
    raise exception 'Only the PO creator or STAFF/ADMIN can void this PO';
  end if;
  if exists (select 1 from public.goods_receipts gr where gr.po_id = p_po_id) then
    raise exception 'Cannot void this PO because goods receipts exist; void the receipts first';
  end if;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'line_no', l.line_no,
             'description', l.description,
             'unit_price', l.unit_price,
             'quantity', l.quantity,
             'unit', l.unit,
             'total_price', l.total_price,
             'pr_item_ids', (select coalesce(jsonb_agg(a.pr_item_id), '[]'::jsonb)
                               from public.po_line_pr_items a where a.po_line_id = l.id)
           ) order by l.line_no), '[]'::jsonb)
    into v_lines
    from public.purchase_order_lines l
    where l.po_id = p_po_id;

  -- One audit row per affected PR so each PR's history shows the void.
  insert into public.purchasing_audit_log (pr_id, po_id, event_type, note, metadata, created_by)
  select distinct
         i.pr_id,
         p_po_id,
         'PURCHASE_ORDER_VOIDED'::text,
         coalesce(nullif(trim(p_reason), ''), 'ลบ PO ที่บันทึกผิด')::text,
         jsonb_build_object('po_number', v_po_number, 'supplier', v_supplier, 'lines', v_lines),
         auth.uid()
    from public.po_line_pr_items a
    join public.purchase_order_lines l on l.id = a.po_line_id
    join public.pr_items i on i.id = a.pr_item_id
    where l.po_id = p_po_id;

  delete from public.po_line_pr_items
    where po_line_id in (select l.id from public.purchase_order_lines l where l.po_id = p_po_id);
  delete from public.purchase_order_lines where po_id = p_po_id;
  delete from public.purchase_orders where id = p_po_id;
end;
$$;

-- 3. Void a goods receipt (restores the remaining quantity on the PO).
create or replace function public.void_goods_receipt(p_receipt_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_po_id uuid;
  v_created_by uuid;
  v_po_number text;
  v_receipt_date date;
  v_delivery_note text;
  v_items jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.has_any_role(array['REQUESTER', 'STAFF', 'ADMIN']::public.app_role[]) then
    raise exception 'Your role cannot void goods receipts';
  end if;

  select r.po_id into v_po_id from public.goods_receipts r where r.id = p_receipt_id;
  if not found then raise exception 'Goods receipt not found'; end if;

  -- Same lock as record_goods_receipt so voiding and receiving cannot interleave.
  select po.po_number into v_po_number from public.purchase_orders po where po.id = v_po_id for update;

  select r.created_by, r.receipt_date, r.delivery_note
    into v_created_by, v_receipt_date, v_delivery_note
    from public.goods_receipts r
    where r.id = p_receipt_id;
  if not found then raise exception 'Goods receipt not found'; end if;

  if v_created_by is distinct from auth.uid()
     and not public.has_any_role(array['STAFF', 'ADMIN']::public.app_role[]) then
    raise exception 'Only the receipt creator or STAFF/ADMIN can void this receipt';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'allocation_id', gi.po_line_pr_item_id,
           'received_quantity', gi.received_quantity,
           'note', gi.note)), '[]'::jsonb)
    into v_items
    from public.goods_receipt_items gi
    where gi.receipt_id = p_receipt_id;

  insert into public.purchasing_audit_log (pr_id, po_id, receipt_id, event_type, note, metadata, created_by)
  select distinct
         i.pr_id,
         v_po_id,
         p_receipt_id,
         'GOODS_RECEIPT_VOIDED'::text,
         coalesce(nullif(trim(p_reason), ''), 'ลบรายการรับของที่บันทึกผิด')::text,
         jsonb_build_object('po_number', v_po_number, 'receipt_date', v_receipt_date,
                            'delivery_note', v_delivery_note, 'items', v_items),
         auth.uid()
    from public.goods_receipt_items gi
    join public.po_line_pr_items a on a.id = gi.po_line_pr_item_id
    join public.pr_items i on i.id = a.pr_item_id
    where gi.receipt_id = p_receipt_id;

  delete from public.goods_receipt_items where receipt_id = p_receipt_id;
  delete from public.goods_receipts where id = p_receipt_id;
end;
$$;

-- 4. Names for the Logbook. Returns display names/emails ONLY for users who
-- appear as actors in the purchasing tables, to signed-in users only.
-- If you prefer not to expose emails, change the select list below.
create or replace function public.list_actor_names()
returns table (id uuid, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id,
         coalesce(nullif(u.raw_user_meta_data ->> 'full_name', ''), u.email)::text
    from auth.users u
    where auth.uid() is not null
      and u.id in (
        select l.created_by from public.purchasing_audit_log l where l.created_by is not null
        union
        select gr.created_by from public.goods_receipts gr
        union
        select po.created_by from public.purchase_orders po
      );
$$;

revoke all on function public.void_purchase_order(uuid, text) from public, anon;
revoke all on function public.void_goods_receipt(uuid, text) from public, anon;
revoke all on function public.list_actor_names() from public, anon;
grant execute on function public.void_purchase_order(uuid, text) to authenticated;
grant execute on function public.void_goods_receipt(uuid, text) to authenticated;
grant execute on function public.list_actor_names() to authenticated;

notify pgrst, 'reload schema';
commit;
