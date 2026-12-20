import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { loadMonth, pages } from "../../src/components/close/load";
import { nextMonth, overdue, phase } from "../../src/components/close/model";
import type { SessionUser } from "../../src/components/layout/navConfig";
import { loadProfitability } from "../../src/lib/profitability";

test("sample stays local and supports the full walkthrough on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const unexpected: string[] = [];
  page.on("request", (req) => {
    if (req.method() !== "GET" || /\/(rest|auth|storage)\/v1\/|\/api\//.test(req.url())) unexpected.push(req.url());
  });
  page.on("pageerror", (err) => unexpected.push(err.message));
  await page.goto("/preview");
  await page.getByRole("button", { name: /Nila Studio/ }).click();
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  for (const label of ["Mark files received", "Send for review", "Approve work", "Create invoice draft"]) {
    await click(label);
  }
  const details = page.locator(".mc-detail");
  await expect(details).toContainText("Draft ready");
  await click("Next month");
  await expect(details).toContainText("Waiting on files");
  await click("Previous month");
  await expect(details).toContainText("Draft ready");
  await click("Reset demo");
  await expect(details).toContainText("Waiting on files");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByLabel("Search tasks").fill("Kesar");
  const [download] = await Promise.all([page.waitForEvent("download"), click("Download filtered CSV")]);
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain("Kesar Paper");
  expect(csv).not.toContain("Nila Studio");
  expect(unexpected).toEqual([]);
});

test("the real register requires a firm session", async ({ request }) => {
  const response = await request.get("/month-close", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(response.headers().location).toContain("/login?redirect=%2Fmonth-close");
});

test("a server row cap cannot silently truncate the register", async () => {
  const page = (data: number[], count: number | null) => Promise.resolve({ data, error: null, count });
  expect(await pages((start) => page([start], 3))).toEqual([0, 1, 2]);
  await expect(pages((start) => page(start ? [] : [1], 2))).rejects.toThrow();
  await expect(pages((start) => page([start], start ? 3 : 2))).rejects.toThrow();
  await expect(pages(() => page([], null))).rejects.toThrow();
});

const member: SessionUser = {
  id: "member", name: "Mira", email: "mira@example.invalid", role: "staff", designation: null,
  isAdmin: false, isReviewer: true, moduleAccess: ["tasks"], orgId: "practice", orgName: "Sample",
  features: { insights: true },
};

// Exercise the real query builder against synthetic replies. No network or credentials.
function sampleClient(billingError = false) {
  const calls: URL[] = [];
  const client = () => createClient("https://example.invalid", "test-only", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        calls.push(url);
        const route = url.pathname.split("/").pop();
        const rows = route === "profiles" ? [{ id: "member", name: "Mira" }]
          : route === "tasks" ? [{
              id: "task1", assigned_to: "member", due_date: "2026-12-31", stage: "Approved",
              clients: { name: "Sample", organization_name: "" }, task_checklist_items: [],
            }] : [{ id: "log1", task_id: "task1", value: 350 }, { id: "log2", task_id: "task1", value: 150 }];
        if (route === "unbilled_time" && billingError) return Response.json({ message: "Unavailable" }, { status: 403 });
        const counted = new Headers(init?.headers).get("prefer")?.includes("count=exact");
        return Response.json(rows, { headers: counted ? { "content-range": "0-" + (rows.length - 1) + "/" + rows.length } : {} });
      },
    },
  });
  return { calls, client };
}

test("staff queries restrict firm and assignment, omit billing and reject missing access", async () => {
  const { client, calls } = sampleClient();
  const signal = new AbortController().signal;
  for (const patch of [{ moduleAccess: [] }, { orgId: "" }, { isPlatformHome: true }]) {
    await expect(loadMonth({ ...member, ...patch }, "2026-12", signal, client)).rejects.toThrow();
  }
  expect(calls).toHaveLength(0);
  const data = await loadMonth(member, "2026-12", signal, client);
  const tasks = calls.find((url) => url.pathname.endsWith("/tasks"))!.searchParams;
  expect(tasks.get("org_id")).toBe("eq.practice");
  expect(tasks.getAll("or")).toEqual([
    "(and(due_date.gte.2026-12-01,due_date.lt.2027-01-01),and(official_due_date.gte.2026-12-01,official_due_date.lt.2027-01-01))",
    "(assigned_to.eq.member,reviewer_id.eq.member)",
  ]);
  expect(calls.some((url) => url.pathname.endsWith("/unbilled_time"))).toBe(false);
  expect(data.jobs[0].owner).toBe("Mira");
  expect(data.jobs[0].unbilled).toBeUndefined();
});

test("approved time is summed per task and billing outages suppress totals", async () => {
  const load = (fail: boolean, insights = true) => loadMonth({ ...member, isAdmin: true, features: { insights } },
    "2026-12", new AbortController().signal, sampleClient(fail).client);
  const ok = await load(false);
  expect(ok.billing).toBe(true);
  expect(ok.jobs[0].unbilled).toBe(500);
  expect(phase(ok.jobs[0])).toBe("Unbilled");
  expect(overdue(ok.jobs[0], "2027-01-01")).toBe(false);
  expect(overdue({ ...ok.jobs[0], stage: "Assigned", due: null, statutory: "2026-12-30" }, "2026-12-31")).toBe(true);
  expect(nextMonth("2027-01", -1)).toBe("2026-12");
  expect(await load(true)).toMatchObject({ billing: false, warning: true });
  expect(await load(false, false)).toMatchObject({ billing: false, warning: false });
});

test("a missing ledger preserves only verified invoice and time data for admins", async () => {
  const queries: URL[] = [];
  let code = "42P01";
  const db = createClient("https://example.invalid", "test-only", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        queries.push(url);
        const table = url.pathname.split("/").pop()!;
        if (table === "practice_profitability") {
          return Response.json({ code, message: 'relation "public.invoice_payments" does not exist' }, { status: 400 });
        }
        const data: Record<string, unknown> = {
          invoices: { id: "i", client_id: "c", subtotal: "900.12" },
          time_logs: { id: "t", user_id: "m", client_id: "c", hours: 1.5, is_billable: true },
          clients: { id: "c", organization_name: "Nila Studio" },
          member_rates: { user_id: "m", bill_rate: 800, cost_rate: 250 },
          firm_members: { id: "m", name: "Mira", is_active: true },
        };
        return Response.json([data[table]], { headers: { "content-range": "0-0/1" } });
      },
    },
  });
  const load = (org?: string) => loadProfitability(db, org, "2026-12-01", "2026-12-19", new AbortController().signal);
  await expect(load()).rejects.toThrow();
  code = "42501";
  await expect(load("firm")).rejects.toThrow();
  expect(queries).toHaveLength(2);
  code = "42P01";
  const report = await load("firm");
  expect(report.withoutPayments).toBe(true);
  expect(report.clients[0]).toMatchObject({ revenue: 900.12, collected: null, hours: 1.5, cost: 375, margin: 525.12 });
  expect(report.staff[0].billable_value).toBe(1200);
  const direct = queries.filter(url => !url.pathname.includes("/rpc/"));
  expect(direct).toHaveLength(4);
  for (const url of direct) expect(url.searchParams.get("org_id")).toBe("eq.firm");
  const invoices = direct.find(url => url.pathname.endsWith("/invoices"))!.searchParams;
  expect(invoices.get("status")).toBe("not.in.(Draft,Cancelled)");
  expect(invoices.getAll("date")).toEqual(["gte.2026-12-01", "lte.2026-12-19"]);
});
