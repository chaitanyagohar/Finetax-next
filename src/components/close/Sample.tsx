"use client";

import { useState } from "react";
import Board from "./Board";
import { type Job, phase } from "./model";

// This module has no auth, database, upload or communication client.
function sample(month: string): Job[] {
  const rows: [string, string, string, string, number, number?, string?][] = [
    ["Nila Studio", "Monthly books", "Mira", "Assigned", 8, 3600, "Sales register"],
    ["Kesar Paper", "Payroll reconciliation", "Aarav", "Submitted for Review", 12, 4800],
    ["Banyan Foods", "GST reconciliation", "Mira", "Approved", 14, 4200],
    ["Mango Press", "GSTR-3B review", "Mira", "In Progress", 17, 2500, "Purchase register"],
    ["Dune Coffee", "Monthly books", "Aarav", "Approved", 21],
    ["Clay & Co.", "Payroll review", "Mira", "Approved", 23, 3200],
    ["Lotus Works", "Bank reconciliation", "", "Assigned", 27, 1800],
  ];
  return rows.map(([client, title, owner, stage, day, unbilled, document], i) => ({
    id: month + "-" + i,
    client,
    title,
    owner,
    stage,
    reviewer: "Riya",
    unbilled,
    due: month + "-" + String(day).padStart(2, "0"),
    statutory: i === 3 ? month + "-20" : null,
    pending: document ? [document] : [],
  }));
}

function advance(job: Job): Job {
  switch (phase(job)) {
    case "Unassigned":
      return { ...job, owner: "Mira" };
    case "Waiting on files":
      return { ...job, pending: [], stage: "In Progress" };
    case "Preparing":
      return { ...job, stage: "Submitted for Review" };
    case "In review":
      return { ...job, stage: "Approved" };
    case "Unbilled":
      return { ...job, draft: true, unbilled: undefined };
    default:
      return job;
  }
}

export default function Sample({ today, offline = false }: { today: string; offline?: boolean }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [changes, setChanges] = useState<Record<string, Job>>({});
  const [version, setVersion] = useState(0);
  return (
    <div className="mc-tour">
      <header>
        <div>
          {/* The same mark is embedded in the portable preview. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/duesk-by-oddlambda-plum-bg.svg" alt="Duesk by Oddlambda" width={112} height={37} />
          <span>Mitra &amp; Co.</span>
          {!offline && <a href="/login">Sign in</a>}
        </div>
      </header>
      <main>
        <div className="mc-sample">
          <p>
            <b>Sample practice</b> · Follow Nila Studio from file collection to an invoice draft. All changes stay
            on this page.
          </p>
          <button
            onClick={() => {
              setMonth(today.slice(0, 7));
              setChanges({});
              setVersion((v) => v + 1);
            }}
          >
            Reset demo
          </button>
        </div>
        <Board
          key={version}
          jobs={sample(month).map((job) => changes[job.id] || job)}
          month={month}
          today={today}
          changeMonth={setMonth}
          billing
          canExport
          sampleAction={(job) => setChanges((old) => ({ ...old, [job.id]: advance(job) }))}
        />
      </main>
    </div>
  );
}
