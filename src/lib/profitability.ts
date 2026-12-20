import type { createClient } from "@/lib/supabase/client";
import { pages } from "@/components/close/load";

type ClientRow = { client_id: string; client: string; revenue: number; collected: number | null; hours: number; cost: number; margin: number };
type StaffRow = { user_id: string; name: string; hours: number; billable_hours: number; cost: number; billable_value: number; available_hours: number };
export type Profit = { clients: ClientRow[]; staff: StaffRow[]; working_days: number; withoutPayments?: boolean };
type Database = ReturnType<typeof createClient>;
type Invoice = { id: string; client_id: string | null; subtotal: number };
type Time = { id: string; client_id: string | null; user_id: string; hours: number; is_billable: boolean };
type Rate = { user_id: string; bill_rate: number; cost_rate: number };
type Client = { id: string; name: string; organization_name: string | null };
type Person = { id: string; name: string; is_active: boolean; invite_pending: boolean };

// Never infer period collections from a lifetime invoice balance. This read-only fallback
// uses the caller's normal session and the same period as the RPC, only for firm admins.
export async function loadProfitability(
  db: Database, adminOrg: string | undefined, from: string, to: string, signal: AbortSignal,
): Promise<Profit> {
  const result = await db.rpc("practice_profitability", { p_from: from, p_to: to }).abortSignal(signal);
  if (!result.error && Array.isArray(result.data?.clients) && Array.isArray(result.data?.staff)) return result.data;
  if (!adminOrg || signal.aborted || result.error?.code !== "42P01" || !result.error.message.includes("invoice_payments"))
    throw Error("Could not load profitability");

  const [invoices, logs, clients, rates, members] = await Promise.all([
    pages<Invoice>((a,b) => db.from("invoices").select("id,client_id,subtotal", {count:"exact"})
      .eq("org_id", adminOrg).not("status","in","(Draft,Cancelled)").gte("date",from).lte("date",to).order("id").range(a,b).abortSignal(signal)),
    pages<Time>((a,b) => db.from("time_logs").select("id,client_id,user_id,hours,is_billable", {count:"exact"})
      .eq("org_id",adminOrg).gte("log_date",from).lte("log_date",to).order("id").range(a,b).abortSignal(signal)),
    pages<Client>((a,b) => db.from("clients").select("id,name,organization_name",{count:"exact"})
      .eq("org_id",adminOrg).order("id").range(a,b).abortSignal(signal)),
    pages<Rate>((a,b) => db.from("member_rates").select("user_id,bill_rate,cost_rate",{count:"exact"})
      .eq("org_id",adminOrg).order("user_id").range(a,b).abortSignal(signal)),
    pages<Person>((a,b) => db.rpc("firm_members", {}, { count:"exact" }).select("id,name,is_active,invite_pending")
      .order("id").range(a,b).abortSignal(signal)),
  ]);
  const index = <T,>(rows: T[], key: (item: T) => string) => {
    const lookup = new Map(rows.map(row => [key(row),row]));
    if (lookup.size !== rows.length) throw Error("The period changed");
    return lookup;
  };
  index(invoices, i => i.id);
  index(logs, l => l.id);
  const byClient = index(clients, c => c.id);
  const byPerson = index(members, m => m.id);
  const cost = index(rates, r => r.user_id);
  let days = 0;
  for (let d = Date.parse(from); d <= Date.parse(to); d += 86400000) if (new Date(d).getUTCDay() !== 0) days++;
  const team = new Map<string,StaffRow>();
  const work = new Map<string,ClientRow>();
  function row(id: string) {
    const c = byClient.get(id);
    if (!c) throw Error("Incomplete directory");
    const found = work.get(id) || { client_id:id, client:c.organization_name?.trim() || c.name, revenue:0, collected:null, hours:0, cost:0, margin:0 };
    work.set(id,found);
    return found;
  }
  for (const member of members) {
    if (member.is_active && !member.invite_pending) team.set(member.id, {
      user_id:member.id, name:member.name || "Member", hours:0, billable_hours:0, cost:0, billable_value:0, available_hours:days*8,
    });
  }
  for (const invoice of invoices) {
    if (!invoice.client_id || !Number.isFinite(Number(invoice.subtotal))) throw Error("Incomplete invoice");
    row(invoice.client_id).revenue += Math.round(Number(invoice.subtotal)*100);
  }
  for (const log of logs) {
    const rate = cost.get(log.user_id);
    const member = byPerson.get(log.user_id);
    if (!member) throw Error("Incomplete team");
    const person = team.get(log.user_id) || { user_id:log.user_id, name:member.name || "Member", hours:0, billable_hours:0, cost:0, billable_value:0, available_hours:days*8 };
    const hours = Number(log.hours);
    const amount = hours * Number(rate?.cost_rate ?? 0);
    if (!Number.isFinite(amount)) throw Error("Incomplete time entry");
    person.hours += hours;
    person.cost += amount;
    if (log.is_billable) {
      person.billable_hours += hours;
      person.billable_value += hours * Number(rate?.bill_rate ?? 0);
    }
    team.set(log.user_id,person);
    if (log.client_id) {
      const client = row(log.client_id);
      client.hours += hours;
      client.cost += amount;
    }
  }
  for (const client of work.values()) {
    client.revenue /= 100;
    client.cost = Math.round(client.cost * 100)/100;
    client.margin = Math.round((client.revenue - client.cost)*100)/100;
  }
  for (const staff of team.values()) staff.cost = Math.round(staff.cost*100)/100;
  return { withoutPayments:true, working_days:days, clients:[...work.values()].sort((a,b)=>b.margin-a.margin), staff:[...team.values()].sort((a,b)=>b.hours-a.hours) };
}
