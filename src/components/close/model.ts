export type Job = {
  id: string;
  title: string;
  client: string;
  due: string | null;
  statutory: string | null;
  owner: string;
  reviewer: string;
  stage: string;
  pending: string[];
  unbilled?: number;
  draft?: boolean;
};

export function nextMonth(month: string, offset: number) {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index - 1 + offset, 1)).toISOString().slice(0, 7);
}

export function phase(job: Job) {
  if (job.draft) return "Draft ready";
  if (job.stage === "Approved") return job.unbilled !== undefined ? "Unbilled" : "Approved";
  if (!job.owner) return "Unassigned";
  if (job.pending.length) return "Waiting on files";
  if (job.stage === "Submitted for Review") return "In review";
  if (job.stage === "Changes Required") return "Changes needed";
  return "Preparing";
}

export function overdue(job: Job, today: string) {
  return job.stage !== "Approved" && [job.due, job.statutory].some((date) => date && date < today);
}

export function describes(job: Job) {
  const step = phase(job);
  switch (step) {
    case "Unassigned":
      return "Assign someone to prepare this work.";
    case "Waiting on files":
      return "Check the documents against the task checklist.";
    case "In review":
      return "Check the work and approve it or request changes.";
    case "Unbilled":
      return "Review the billable time before creating an invoice draft.";
    case "Approved":
      return "The team has approved this task. Check the task for filing details.";
    case "Changes needed":
      return "Check the reviewer’s comments and send the revised work back.";
    case "Draft ready":
      return "The draft is ready for a final check. Nothing has been sent.";
    default:
      return "Finish the preparation and send the work to the reviewer.";
  }
}
