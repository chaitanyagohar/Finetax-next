/** Placeholder rows shown while a list loads, shaped like the rows that will replace them. */
export function ListSkeleton({ label, rows = 6 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" className="divide-y divide-border">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3.5" style={{ opacity: 1 - i * 0.12 }}>
          <div className="skeleton h-8 w-8 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="skeleton h-3 w-2/5" />
            <div className="skeleton h-2.5 w-1/4" />
          </div>
          <div className="hidden w-24 space-y-2 sm:block">
            <div className="skeleton ml-auto h-3 w-16" />
            <div className="skeleton ml-auto h-2.5 w-10" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Lives in the actual table so the column headers, permissions and breakpoints are shared. */
export function PendingRows({ columns, rows = 5, label }: { columns: number; rows?: number; label: string }) {
  return (
    <tbody aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <tr key={i} aria-hidden>
          {Array.from({ length: columns }, (_, j) => (
            <td key={j}>
              <div className={j === 0 ? "space-y-2 py-1" : ""}>
                <div className="skeleton h-3 min-w-10" style={{ width: (65 + ((i+j) % 4) * 9) + "%" }} />
                {j === 0 && <div className="skeleton h-2 w-1/2" />}
              </div>
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

export function TableSkeleton({ columns, rows, label }: { columns: string[]; rows?: number; label: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead><tr>{columns.map((col, i) => <th key={col} className={i ? "text-right" : ""}>{col}</th>)}</tr></thead>
        <PendingRows columns={columns.length} rows={rows} label={label} />
      </table>
    </div>
  );
}

export function PendingCards({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="divide-y divide-border md:hidden">
      {[0,1,2,3,4].map(n => (
        <div key={n} aria-hidden className="space-y-2 px-4 py-3">
          <div className="flex items-center justify-between">
            <div className="skeleton h-3 w-2/5" /><div className="skeleton h-5 w-16 rounded-full" />
          </div>
          <div className="skeleton h-3 w-2/3" />
          <div className="flex justify-between"><div className="skeleton h-3 w-1/3" /><div className="skeleton h-3 w-1/4" /></div>
        </div>
      ))}
    </div>
  );
}
