-- PR Desk v3.3 migration
-- Prerequisites: original PR schema (create_pr_with_items), v3, v3.1 and v3.2.
-- Review and run it yourself in the Supabase SQL Editor; nothing is applied automatically.
--
-- What this adds
--   1. pr_requests.project_name            - project the PR belongs to.
--   2. pr_items.quoted_quantity / quoted_unit / quoted_unit_price
--                                          - figures taken from the supplier quotation when the PR is
--                                            registered. These are ESTIMATES. The real quantity/price
--                                            still lives on the PO lines (purchase_order_lines).
--   3. create_pr_with_quotation(...)       - registers a PR with project + quotation figures in one
--                                            transaction. It calls the existing create_pr_with_items
--                                            (so its role checks, numbering and audit logging still
--                                            apply) and then fills the new columns. If the new columns
--                                            cannot be matched to the created items, everything rolls back.
--
-- The existing create_pr_with_items function is NOT modified.
-- All statements are additive (add column / create function); nothing is deleted.

begin;

-- 1 + 2. New columns (nullable, so existing PRs are unaffected).
alter table public.pr_requests
  add column if not exists project_name text;
alter table public.pr_requests
  drop constraint if exists pr_requests_project_name_not_blank;
alter table public.pr_requests
  add constraint pr_requests_project_name_not_blank
  check (project_name is null or length(btrim(project_name)) > 0);

alter table public.pr_items
  add column if not exists quoted_quantity numeric(14, 3),
  add column if not exists quoted_unit text,
  add column if not exists quoted_unit_price numeric(14, 2);
alter table public.pr_items
  drop constraint if exists pr_items_quoted_values_valid;
alter table public.pr_items
  add constraint pr_items_quoted_values_valid
  check (
    (quoted_quantity is null or quoted_quantity > 0)
    and (quoted_unit_price is null or quoted_unit_price >= 0)
    and (quoted_unit is null or length(btrim(quoted_unit)) > 0)
  );

-- Only needed if the original schema grants SELECT per column; harmless otherwise.
grant select (project_name) on public.pr_requests to authenticated;
grant select (quoted_quantity, quoted_unit, quoted_unit_price) on public.pr_items to authenticated;

-- 3. Register a PR together with its project and quotation figures.
-- p_items: [{ "description": text, "work_type": text, "quantity": number|null,
--             "unit": text|null, "unit_price": number|null }, ...]
create or replace function public.create_pr_with_quotation(
  p_pr_number text,
  p_project_name text,
  p_opened_date date,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pr_number text := btrim(coalesce(p_pr_number, ''));
  v_project text := nullif(btrim(coalesce(p_project_name, '')), '');
  v_base jsonb;
  v_pr_id uuid;
  v_count int;
  v_updated int;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.has_any_role(array['REQUESTER', 'STAFF', 'ADMIN']::public.app_role[]) then
    raise exception 'Your role cannot register PRs';
  end if;
  if v_pr_number = '' then raise exception 'PR number is required'; end if;
  if v_project is null then raise exception 'Project name is required'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one item is required';
  end if;
  v_count := jsonb_array_length(p_items);

  -- Validate the quotation figures before anything is written.
  if exists (
    select 1
      from jsonb_array_elements(p_items) as x(item)
     where nullif(btrim(x.item ->> 'description'), '') is null
        or coalesce((nullif(x.item ->> 'quantity', ''))::numeric, 1) <= 0
        or coalesce((nullif(x.item ->> 'unit_price', ''))::numeric, 0) < 0
  ) then
    raise exception 'Each item needs a description, a quantity above 0 and a price of 0 or more';
  end if;

  -- Items in the shape the existing function already accepts.
  select jsonb_agg(
           jsonb_build_object('description', btrim(x.item ->> 'description'), 'work_type', x.item ->> 'work_type')
           order by x.ordinality)
    into v_base
    from jsonb_array_elements(p_items) with ordinality as x(item, ordinality);

  perform public.create_pr_with_items(
    p_pr_number := v_pr_number,
    p_opened_date := p_opened_date,
    p_sap_no := null,
    p_items := v_base
  );

  select r.id into v_pr_id
    from public.pr_requests r
   where r.pr_number = v_pr_number and r.created_by = auth.uid();
  if v_pr_id is null then
    raise exception 'The created PR could not be located; nothing was saved';
  end if;

  update public.pr_requests set project_name = v_project where id = v_pr_id;

  update public.pr_items i
     set quoted_quantity = q.quantity,
         quoted_unit = q.unit,
         quoted_unit_price = q.unit_price
    from (
      select x.ordinality::int as line_no,
             (nullif(x.item ->> 'quantity', ''))::numeric as quantity,
             nullif(btrim(x.item ->> 'unit'), '') as unit,
             (nullif(x.item ->> 'unit_price', ''))::numeric as unit_price
        from jsonb_array_elements(p_items) with ordinality as x(item, ordinality)
    ) q
   where i.pr_id = v_pr_id and i.line_no = q.line_no;
  get diagnostics v_updated = row_count;

  if v_updated <> v_count then
    raise exception 'Quotation details could not be matched to the PR items by line number; nothing was saved';
  end if;

  return v_pr_id;
end;
$$;

revoke all on function public.create_pr_with_quotation(text, text, date, jsonb) from public, anon;
grant execute on function public.create_pr_with_quotation(text, text, date, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
