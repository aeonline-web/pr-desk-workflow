-- PR Desk v3.4 migration: optional quotation header details on each PR.
-- Prerequisites: the original PR schema plus v3, v3.1, v3.2, and v3.3.
-- Review and run this file yourself in Supabase SQL Editor; it is not applied automatically.
-- All changes are additive. Existing PR rows remain valid with NULL quotation fields.

begin;

alter table public.pr_requests
  add column if not exists quotation_no text,
  add column if not exists quotation_supplier text;

alter table public.pr_requests
  drop constraint if exists pr_requests_quotation_no_not_blank,
  drop constraint if exists pr_requests_quotation_supplier_not_blank;

alter table public.pr_requests
  add constraint pr_requests_quotation_no_not_blank
    check (quotation_no is null or length(btrim(quotation_no)) > 0),
  add constraint pr_requests_quotation_supplier_not_blank
    check (quotation_supplier is null or length(btrim(quotation_supplier)) > 0);

-- Needed only if the original installation grants column-level SELECT.
grant select (quotation_no, quotation_supplier) on public.pr_requests to authenticated;

-- Keep the existing v3.3 registration RPC intact for older app versions.
-- This wrapper calls it first, then writes optional quotation header values in the
-- same transaction. Quotation line figures remain in pr_items.quoted_* and actual
-- purchasing amounts remain in purchase_order_lines.
create or replace function public.create_pr_with_quote_header(
  p_pr_number text,
  p_project_name text,
  p_opened_date date,
  p_quotation_no text,
  p_quotation_supplier text,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pr_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not public.has_any_role(array['REQUESTER', 'STAFF', 'ADMIN']::public.app_role[]) then
    raise exception 'Your role cannot register PRs';
  end if;

  v_pr_id := public.create_pr_with_quotation(
    p_pr_number := p_pr_number,
    p_project_name := p_project_name,
    p_opened_date := p_opened_date,
    p_items := p_items
  );

  if v_pr_id is null then
    raise exception 'The created PR could not be located; nothing was saved';
  end if;

  update public.pr_requests
     set quotation_no = nullif(btrim(coalesce(p_quotation_no, '')), ''),
         quotation_supplier = nullif(btrim(coalesce(p_quotation_supplier, '')), '')
   where id = v_pr_id;

  if not found then
    raise exception 'Quotation details could not be saved; nothing was saved';
  end if;

  return v_pr_id;
end;
$$;

revoke all on function public.create_pr_with_quote_header(text, text, date, text, text, jsonb) from public, anon;
grant execute on function public.create_pr_with_quote_header(text, text, date, text, text, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
