-- Add soft-cancel support for PR Desk v3.
-- Prerequisites: original PR schema and migration 20261202_v3_po_receiving_logbook.sql.
-- This marks all PR items CANCELLED, closes the PR and writes an audit event.
-- It never deletes the PR; cancellation is blocked once any PO allocation exists.

begin;

create or replace function public.cancel_pr(p_pr_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_created_by uuid;
  v_closed_at timestamptz;
  v_pr_number text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not public.has_any_role(array['REQUESTER', 'STAFF', 'ADMIN']::public.app_role[]) then
    raise exception 'Your role cannot cancel PRs';
  end if;

  select p.created_by, p.closed_at, p.pr_number
    into v_created_by, v_closed_at, v_pr_number
    from public.pr_requests p
    where p.id = p_pr_id
    for update;
  if not found then
    raise exception 'PR not found';
  end if;
  if v_created_by is distinct from auth.uid()
     and not public.has_any_role(array['STAFF', 'ADMIN']::public.app_role[]) then
    raise exception 'Only the PR owner or STAFF/ADMIN can cancel this PR';
  end if;
  if v_closed_at is not null then
    raise exception 'PR is already closed and cannot be cancelled';
  end if;
  if not exists (select 1 from public.pr_items i where i.pr_id = p_pr_id) then
    raise exception 'Cannot cancel a PR without items';
  end if;
  if exists (
    select 1
    from public.pr_items i
    join public.po_line_pr_items a on a.pr_item_id = i.id
    where i.pr_id = p_pr_id
  ) then
    raise exception 'Cannot cancel this PR because a PO has already been recorded';
  end if;

  update public.pr_items
    set status = 'CANCELLED'::public.pr_item_status,
        result_note = coalesce(nullif(trim(p_reason), ''), 'ยกเลิก PR')
    where pr_id = p_pr_id
      and status is distinct from 'CANCELLED'::public.pr_item_status;

  update public.pr_requests
    set closed_at = now(), closed_by = auth.uid()
    where id = p_pr_id;

  insert into public.purchasing_audit_log (pr_id, event_type, note, metadata, created_by)
  values (
    p_pr_id,
    'PR_CANCELLED',
    coalesce(nullif(trim(p_reason), ''), 'ยกเลิก PR โดยผู้ใช้'),
    jsonb_build_object('pr_number', v_pr_number, 'reason', nullif(trim(p_reason), '')),
    auth.uid()
  );
end;
$$;

revoke all on function public.cancel_pr(uuid, text) from public, anon;
grant execute on function public.cancel_pr(uuid, text) to authenticated;
notify pgrst, 'reload schema';
commit;
