"use client";

import { useRef, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Download, RotateCw, Search, X } from "lucide-react";
import { formatDate, formatINR } from "@/lib/format";
import { downloadCsv } from "@/lib/csv";
import { type Job, describes, nextMonth, overdue, phase } from "./model";

type Props = {
  jobs: Job[];
  pending?: boolean;
  today: string;
  month: string;
  changeMonth: (month: string) => void;
  billing: boolean;
  canExport: boolean;
  sampleAction?: (job: Job) => void;
};

function badge(job: Job) {
  const label = phase(job);
  const color =
    (
      {
        Approved: "green",
        "Draft ready": "green",
        "Waiting on files": "amber",
        "In review": "purple",
        Unassigned: "red",
        "Changes needed": "red",
        Unbilled: "amber",
      } as Record<string, string>
    )[label] || "neutral";
  return <span className={"mc-badge " + color}>{label}</span>;
}

const sampleLabel: Record<string, string> = {
  "Waiting on files": "Mark files received",
  Preparing: "Send for review",
  "Changes needed": "Send for review",
  "In review": "Approve work",
  Unbilled: "Create invoice draft",
  Unassigned: "Assign to Mira",
};

export default function Board({ pending = false, jobs, month, today, billing, canExport, changeMonth, sampleAction }: Props) {
  const [filter, setFilter] = useState("All tasks");
  const [query, setQuery] = useState("");
  const [active, setActive] = useState("");
  const [limit, setLimit] = useState(40);
  const details = useRef<HTMLElement>(null);
  const [status, setStatus] = useState("");
  const title = new Date(month + "-01T12:00:00Z").toLocaleDateString("en-IN", {
    year: "numeric",
    month: "long",
    timeZone: "Asia/Kolkata",
  });
  const approved = jobs.filter((j) => j.stage === "Approved").length;
  const filters: Record<string, (j: Job) => boolean> = {
    "All tasks": () => true,
    Overdue: (j) => overdue(j, today),
    "Waiting on files": (j) => phase(j) === "Waiting on files",
    "In review": (j) => phase(j) === "In review",
    ...(billing ? { Unbilled: (j: Job) => phase(j) === "Unbilled" } : {}),
    Approved: (j) => j.stage === "Approved",
  };
  const metricKeys = ["All tasks", "Overdue", "In review", billing ? "Unbilled" : "Waiting on files"];
  const visible = jobs.filter(
    (j) =>
      filters[filter](j) &&
      [j.client, j.title, j.owner, j.reviewer].some((text) =>
        text.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  );
  const selected = visible.find((j) => j.id === active) || visible[0];
  function choose(key: string) {
    setQuery("");
    setFilter(key);
    setActive("");
    setStatus("");
    setLimit(40);
  }
  function show(job: Job) {
    setActive(job.id);
    setStatus("");
    if (details.current && getComputedStyle(details.current).position === "static") {
      details.current?.focus({ preventScroll: true });
      details.current?.scrollIntoView({ block: "start" });
    }
  }
  function move(offset: number) {
    choose("All tasks");
    changeMonth(nextMonth(month, offset));
  }
  function exportView() {
    downloadCsv(
      "Duesk-" + month + ".csv",
      [
        "Client",
        "Task",
        "Owner",
        "Reviewer",
        "Internal",
        "Statutory",
        "Stage",
        "Pending documents",
        ...(billing ? ["Unbilled INR"] : []),
      ],
      visible.map((j) => [
        j.client,
        j.title,
        j.owner,
        j.reviewer,
        j.due,
        j.statutory,
        phase(j),
        j.pending.length,
        ...(billing ? [j.unbilled ?? ""] : []),
      ]),
    );
  }
  return (
    <div className="mc" aria-busy={pending}>
      <header className="mc-head">
        <div>
          <p className="mc-cap">Compliance &amp; work</p>
          <h1>Month close</h1>
        </div>
        <div className="mc-period">
          <button aria-label="Previous month" onClick={() => move(-1)}>
            <ChevronLeft size={18} />
          </button>
          <button
            title="Go to current month"
            onClick={() => {
              choose("All tasks");
              changeMonth(today.slice(0, 7));
            }}
          >
            {title}
          </button>
          <button aria-label="Next month" onClick={() => move(1)}>
            <ChevronRight size={18} />
          </button>
          {!sampleAction && (
            <button aria-label="Refresh register" onClick={() => move(0)}>
              <RotateCw size={17} />
            </button>
          )}
        </div>
      </header>
      <section inert={pending} className="mc-summary" aria-label="Filter by priority">
        {metricKeys.map((key) => {
          const matches = jobs.filter(filters[key]);
          const value =
            key === "Unbilled" ? formatINR(matches.reduce((s, j) => s + (j.unbilled || 0), 0)) : matches.length;
          return (
            <button key={key} aria-pressed={key === filter} onClick={() => choose(key)}>
              <span>{key}</span>
              <strong>{pending ? "…" : value}</strong>
            </button>
          );
        })}
      </section>
      <div className="mc-progress" aria-hidden={pending}>
        <strong>
          {approved} of {jobs.length} approved
        </strong>
        <progress max={jobs.length || 1} value={approved} aria-label="Approved tasks" />
        <span>{jobs.length ? Math.round((approved / jobs.length) * 100) : 0}%</span>
      </div>
      <div className="mc-body" inert={pending}>
        <section className="mc-table" id="register" aria-label="Task register">
          <div className="mc-tools">
            <label>
              <Search size={17} />
              <input
                aria-label="Search tasks"
                type="search"
                value={query}
                placeholder="Search clients, tasks or team"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(40);
                  setStatus("");
                }}
              />
            </label>
            <select aria-label="Filter tasks" value={filter} onChange={(e) => choose(e.target.value)}>
              {Object.keys(filters).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            {canExport && (
              <button
                onClick={exportView}
                disabled={!visible.length}
                title="Download filtered CSV"
                aria-label="Download filtered CSV"
              >
                <Download size={17} />
              </button>
            )}
          </div>
          <div className="mc-row mc-cap">
            <span>Client &amp; task</span>
            <span>Owner / due</span>
            <span>Stage</span>
          </div>
          {visible.slice(0, limit).map((job) => (
            <button
              key={job.id}
              aria-pressed={job.id === selected?.id}
              className="mc-row"
              onClick={() => show(job)}
            >
              <span>
                <b>{job.client}</b>
                <small>{job.title}</small>
              </span>
              <span>
                <b>{job.owner || "Unassigned"}</b>
                <small className={overdue(job, today) ? "mc-late" : ""}>
                  {formatDate(job.due || job.statutory)}
                  {overdue(job, today) ? " · Late" : ""}
                </small>
              </span>
              {badge(job)}
            </button>
          ))}
          {visible.length > limit && (
            <button className="mc-more" onClick={() => setLimit((n) => n + 40)}>
              Show more · {visible.length - limit} left
            </button>
          )}
          {pending && [0,1,2,3,4,5].map(i => (
            <div className="mc-row" aria-hidden key={i}>
              <span className="space-y-2"><span className="skeleton block h-3 w-2/3" /><span className="skeleton block h-3 w-1/2" /></span>
              <span className="skeleton block h-5 w-20" />
              <span className="skeleton block h-6 w-24" />
            </div>
          ))}
          {!pending && !visible.length && (
            <div className="mc-empty">
              <b>{jobs.length ? "No matches" : "No tasks due this month"}</b>
              {jobs.length ? (
                <button onClick={() => choose("All tasks")}>Clear filters</button>
              ) : (
                <button
                  onClick={() => {
                    choose("All tasks");
                    changeMonth(today.slice(0, 7));
                  }}
                >
                  Go to this month
                </button>
              )}
            </div>
          )}
        </section>
        {pending && (
          <aside className="mc-detail space-y-5" aria-hidden>
            <div className="skeleton h-6 w-24" /><div className="skeleton h-7 w-3/4" />
            {[0,1,2,3,4].map(n => <div key={n} className="skeleton h-4" />)}
            <div className="skeleton h-11" />
          </aside>
        )}
        {selected && (
          <aside ref={details} className="mc-detail" tabIndex={-1} aria-label="Selected task">
            <div className="mc-between">
              {badge(selected)}
              <button
                className="mc-back"
                onClick={() => {
                  document.querySelector<HTMLButtonElement>(".mc-row[aria-pressed=true]")?.focus();
                  document.getElementById("register")?.scrollIntoView();
                }}
              >
                <X size={16} /> Back to list
              </button>
            </div>
            <h2>{selected.client}</h2>
            <p>{selected.title}</p>
            <dl>
              <dt>Prepared by</dt>
              <dd>{selected.owner || "Unassigned"}</dd>
              <dt>Reviewer</dt>
              <dd>{selected.reviewer || "Unassigned"}</dd>
              <dt>Internal target</dt>
              <dd>{formatDate(selected.due)}</dd>
              <dt>Statutory date</dt>
              <dd>{formatDate(selected.statutory)}</dd>
              {billing && selected.unbilled !== undefined && (
                <>
                  <dt>Unbilled time</dt>
                  <dd>{formatINR(selected.unbilled)}</dd>
                </>
              )}
            </dl>
            {selected.pending.length > 0 && (
              <section>
                <b>Still needed</b>
                <ul>
                  {selected.pending.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              </section>
            )}
            <p>{describes(selected)}</p>
            {sampleAction ? (
              sampleLabel[phase(selected)] && (
                <button
                  className="mc-cta"
                  onClick={() => {
                    sampleAction(selected);
                    choose("All tasks");
                    setActive(selected.id);
                    setStatus(sampleLabel[phase(selected)] + " · Sample updated");
                  }}
                >
                  {sampleLabel[phase(selected)]}
                  <ArrowRight size={17} />
                </button>
              )
            ) : (
              <>
                <a className="mc-cta" href={"/tasks?task=" + encodeURIComponent(selected.id)}>
                  Open task <ArrowRight size={17} />
                </a>
                {billing && phase(selected) === "Unbilled" && (
                  <a
                    className="mc-cta secondary"
                    href={"/insights?billingTask=" + encodeURIComponent(selected.id)}
                  >
                    Review unbilled time <ArrowRight size={17} />
                  </a>
                )}
              </>
            )}
            <p role="status">{status}</p>
          </aside>
        )}
      </div>
      <footer>
        Includes tasks with an internal or statutory date in {title}.
        {billing &&
          " Unbilled covers approved tasks with outstanding billable time from the last 365 days, before tax."}
      </footer>
    </div>
  );
}
