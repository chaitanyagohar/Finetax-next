"use client";

import { useEffect, useState } from "react";
import { useCurrentUser } from "@/components/layout/UserContext";
import { hasFeature } from "@/lib/features";
import { istDate } from "@/lib/format";
import { loadMonth } from "@/components/close/load";
import Board from "@/components/close/Board";

export default function MonthClose() {
  const user = useCurrentUser();
  const today = istDate();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<Awaited<ReturnType<typeof loadMonth>> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!user) return;
    const request = new AbortController();
    const limit = setTimeout(() => {
      request.abort();
      setFailed(true);
    }, 30000);
    loadMonth(user, month, request.signal)
      .then((result) => {
        if (!request.signal.aborted) setData(result);
      })
      .catch(() => {
        if (!request.signal.aborted) setFailed(true);
      })
      .finally(() => clearTimeout(limit));
    return () => {
      clearTimeout(limit);
      request.abort();
    };
  }, [month, user, reload]);
  function refresh(period: string) {
    setData(null);
    setFailed(false);
    setMonth(period);
    setReload((n) => n + 1);
  }
  if (!user) return null;
  if (failed)
    return (
      <div role="alert">
        Couldn’t load the full register.{" "}
        <button className="underline" onClick={() => refresh(month)}>
          Try again
        </button>
      </div>
    );

  return (
    <>
      {!data && <span role="status" className="sr-only">Checking tasks and deadlines…</span>}
      {data?.warning && (
        <p role="alert" className="mb-4 text-sm text-danger">
          Billing is unavailable. Check unbilled time in Practice insights.
        </p>
      )}
      <Board
        key={month + String(data?.billing)}
        pending={!data}
        jobs={data?.jobs ?? []}
        today={today}
        month={month}
        changeMonth={refresh}
        billing={data?.billing ?? (user.isAdmin && hasFeature(user, "insights"))}
        canExport={user.isAdmin || !!user.permissions?.includes("export_data")}
      />
    </>
  );
}
