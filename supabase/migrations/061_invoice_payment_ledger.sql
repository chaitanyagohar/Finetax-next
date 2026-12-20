-- Repair an absent ledger on the Finetax-next schema through 060.
-- Run with a backup in staging first. An existing ledger is never replaced.
-- If any payment history is found, recover the original ledger before retrying.
begin;
set local lock_timeout = '5s';
do $repair$
begin
  if to_regclass('public.invoice_payments') is not null then
    -- Validate the reporting and payment columns without reading a single record.
    perform id, org_id, invoice_id, amount, paid_on, gateway_payment_id
      from public.invoice_payments limit 0;
    return;
  end if;
  if to_regprocedure('public.invoice_payments_before_insert()') is null
     or to_regprocedure('public.sync_invoice_paid()') is null
     or to_regprocedure('public.audit_row_change()') is null
     or to_regprocedure('public.invoice_in_scope(uuid)') is null then
    raise exception 'Restore the original schema and migrations through 060 before repairing the ledger.';
  end if;
  -- A renamed or moved table must not be shadowed by a second ledger.
  if exists (select 1 from pg_catalog.pg_trigger
               where tgfoid = 'public.sync_invoice_paid()'::regprocedure and not tgisinternal)
     or exists (select 1 from pg_catalog.pg_class where relname = 'invoice_payments' and relkind in ('r','p','v','m')) then
    raise exception 'An existing ledger was detected. Check its name and schema before restoring.';
  end if;
  lock table public.invoices, public.invoice_payment_links in share row exclusive mode;
  if exists (select 1 from public.invoices where amount_paid <> 0 or status in ('Paid','Partially Paid'))
     or exists (select 1 from public.invoice_payment_links where status = 'paid' or paid_at is not null)
     or exists (select 1 from public.audit_logs where entity in ('PAYMENT','PAYMENTS')
                or action in ('RECORD_PAYMENT','DELETE_PAYMENT','ONLINE_PAYMENT')) then
    raise exception 'Payment history detected. Restore invoice_payments from backup and reconcile receipts. No empty ledger was created.';
  end if;

  create table public.invoice_payments (
    id uuid primary key default gen_random_uuid(),
    invoice_id uuid not null references public.invoices(id) on delete cascade,
    amount numeric(12,2) not null check (amount > 0),
    paid_on date default (now() at time zone 'Asia/Kolkata')::date not null,
    mode text not null default 'Bank Transfer',
    reference text, notes text, recorded_by uuid, created_at timestamptz not null default now(),
    org_id uuid not null default public.default_org_id() references public.organizations(id) on delete restrict,
    gateway_payment_id text
  );
  create index invoice_payments_invoice_idx on public.invoice_payments(invoice_id, paid_on desc);
  create index invoice_payments_org_paid_idx on public.invoice_payments(org_id, paid_on);
  create unique index invoice_payments_gateway_payment_uidx on public.invoice_payments(gateway_payment_id)
    where gateway_payment_id is not null;

  alter table public.invoice_payments enable row level security;
  revoke all on public.invoice_payments from public, anon, authenticated;
  grant select, delete on public.invoice_payments to authenticated;
  grant insert(invoice_id,amount,paid_on,mode,reference,notes) on public.invoice_payments to authenticated;
  grant select, insert on public.invoice_payments to service_role;
  create policy org_isolation on public.invoice_payments as restrictive to authenticated
    using (org_id = (select public.current_org_id())) with check (org_id = (select public.current_org_id()));
  create policy invoice_payments_module_gate on public.invoice_payments as restrictive to authenticated
    using (public.has_module('invoices')) with check (public.has_module('invoices'));
  create policy scope_visibility on public.invoice_payments as restrictive to authenticated
    using ((select public.my_scope()) = 'firm' or public.invoice_in_scope(invoice_id));
  create policy payments_select_active on public.invoice_payments for select to authenticated
    using ((select public.is_active_user()));
  create policy payments_insert_active on public.invoice_payments for insert to authenticated
    with check ((select public.is_active_user()));
  create policy payments_delete_admin on public.invoice_payments for delete to authenticated
    using ((select public.is_admin()));

  create trigger invoice_payments_before_insert before insert on public.invoice_payments
    for each row execute function public.invoice_payments_before_insert();
  create trigger invoice_payments_sync after insert or delete on public.invoice_payments
    for each row execute function public.sync_invoice_paid();
  create trigger zz_inherit_org before insert or update of invoice_id on public.invoice_payments
    for each row execute function public.inherit_org_id('invoices','invoice_id');
  create trigger zz_audit_payments after insert or delete on public.invoice_payments
    for each row execute function public.audit_row_change('PAYMENTS','PAYMENT','id');
end $repair$;
notify pgrst, 'reload schema';
commit;
