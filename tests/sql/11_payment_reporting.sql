-- Run in the disposable two-firm database after 10_isolation.sql. All writes roll back.
begin;
select t.as_user('a0000000-0000-0000-0000-0000000000a1');
set local role authenticated;
insert into public.invoice_payments(invoice_id, amount, paid_on, reference)
  select id, 123.45, current_date, 'report-fixture' from public.invoices
  where org_id='a0000000-0000-0000-0000-00000000000a' and status = 'Sent' limit 1;
select t.ok('Payment sync updates the invoice',
  exists (select 1 from public.invoices where amount_paid = 123.45));
select t.ok('Period collections use payment date and preserve paise',
  (select sum((c->>'collected')::numeric) from jsonb_array_elements(
     public.practice_profitability(current_date, current_date)->'clients') c) = 123.45);
select t.ok('Receipts do not appear in a different period',
  (select coalesce(sum((c->>'collected')::numeric),0) from jsonb_array_elements(
    public.practice_profitability(current_date-7, current_date-1)->'clients') c) = 0);
select t.ok('Dashboard also reads collections',
  (public.dashboard_finance(null,null)->>'collected')::numeric = 123.45);
reset role;
select t.as_user('b0000000-0000-0000-0000-0000000000b1');
set local role authenticated;
select t.ok('Another firm cannot read this receipt',
  not exists (select 1 from public.invoice_payments where reference='report-fixture'));
select t.ok('Another firm’s report excludes the receipt',
  (select coalesce(sum((c->>'collected')::numeric),0) from jsonb_array_elements(
    public.practice_profitability(current_date,current_date)->'clients') c) = 0);
reset role;
select t.as_user('a0000000-0000-0000-0000-0000000000a1');
set local role authenticated;
delete from public.invoice_payments where reference='report-fixture';
select t.ok('Reversing this fixture restores the balance',
  not exists (select 1 from public.invoices where amount_paid <> 0));
rollback;
