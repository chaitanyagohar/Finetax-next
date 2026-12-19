import { createClient } from "@/lib/supabase/client";
import { hasFeature } from "@/lib/features";
import type { SessionUser } from "@/components/layout/navConfig";
import { type Job, nextMonth } from "./model";

type BillingLine = { id: string; task_id: string | null; value: number };
type RecordRow = {
  id: string;
  title: string;
  stage: string;
  due_date: string | null;
  official_due_date: string | null;
  assigned_to: string | null;
  reviewer_id: string | null;
  organisation: string | null;
  clients: { name: string; organization_name: string } | null;
  task_checklist_items: { kind: string; status: string; label: string }[];
};

// Use the actual page length when the project has a lower row cap. Never display a partial close.
export async function pages<T>(
  request: (
    start: number,
    end: number,
  ) => PromiseLike<{
    data: unknown;
    error: unknown;
    count: number | null;
  }>,
) {
  const result: T[] = [];
  let expected: number | undefined;
  for (let i = 0; i < 100; i++) {
    const { data, error, count } = await request(result.length, result.length + 499);
    if (error || !Array.isArray(data) || count === null || (expected !== undefined && expected !== count))
      throw Error("Reload required");
    expected = count;
    result.push(...(data as T[]));
    if (result.length === count) return result;
    if (!data.length || result.length > count) break;
  }
  throw Error("Incomplete list");
}

export async function loadMonth(user: SessionUser, month: string, signal: AbortSignal, client = createClient) {
  if (!user.orgId || user.isPlatformHome || (!user.isAdmin && !user.moduleAccess.includes("tasks"))) {
    throw Error("Tasks access required");
  }
  const supabase = client();
  const billing = user.isAdmin && hasFeature(user, "insights");
  const fromDate = month + "-01",
    toDate = nextMonth(month, 1) + "-01";
  const tasks = pages<RecordRow>((start, end) => {
    let query = supabase
      .from("tasks")
      .select(
        "id,title,stage,due_date,official_due_date,assigned_to,reviewer_id,organisation,clients!client_id(name,organization_name),task_checklist_items(kind,status,label)",
        { count: "exact" },
      )
      .eq("org_id", user.orgId)
      .or(
        `and(due_date.gte.${fromDate},due_date.lt.${toDate}),and(official_due_date.gte.${fromDate},official_due_date.lt.${toDate})`,
      );
    if (!user.isAdmin) query = query.or(`assigned_to.eq.${user.id},reviewer_id.eq.${user.id}`);
    return query.order("due_date").order("id").range(start, end).abortSignal(signal);
  });
  const people = pages<{ id: string; name: string }>((start, end) =>
    supabase
      .from("profiles")
      .select("id,name", { count: "exact" })
      .order("id")
      .range(start, end)
      .abortSignal(signal),
  );
  const [records, profiles, time] = await Promise.all([
    tasks,
    people,
    billing
      ? pages<BillingLine>((start, end) =>
          supabase
            .rpc("unbilled_time", {}, { count: "exact" })
            .select("task_id,value,id")
            .order("id")
            .range(start, end)
            .abortSignal(signal),
        ).catch(() => null)
      : [],
  ]);
  if (new Set(records.map((t) => t.id)).size !== records.length) throw Error("Records changed");
  // Suppress amounts if entries changed between pages, even when the total count stayed the same.
  const complete = time !== null && new Set(time.map((entry) => entry.id)).size === time.length;
  const values = new Map<string, number>();
  for (const line of complete ? time : []) {
    if (line.task_id) values.set(line.task_id, (values.get(line.task_id) || 0) + Number(line.value));
  }
  const names = new Map(profiles.map((person) => [person.id, person.name]));
  const member = (id: string | null) => (id ? names.get(id) || "Team member" : "");
  const jobs: Job[] = records.map((t) => ({
    id: t.id,
    title: t.title,
    client: t.clients?.organization_name || t.clients?.name || t.organisation || "Internal",
    due: t.due_date,
    statutory: t.official_due_date,
    stage: t.stage,
    owner: member(t.assigned_to),
    reviewer: member(t.reviewer_id),
    pending: t.task_checklist_items
      .filter((item) => item.kind === "document" && item.status === "pending")
      .map((item) => item.label),
    unbilled: values.get(t.id),
  }));
  return { jobs, billing: billing && complete, warning: !complete };
}
