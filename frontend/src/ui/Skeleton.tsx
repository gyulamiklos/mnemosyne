/** Stands where the content will be, in its shape. It appears only after 300 ms (`ui-skeleton`). */
export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return <div aria-hidden="true" className={`ui-skeleton rounded bg-zinc-700 ${className}`} />
}

/** A whole list or gallery that is loading. `label` is what a screen reader hears. */
export function SkeletonList({ label, shape, count = 8 }: { label: string; shape: 'rows' | 'cards' | 'photos'; count?: number }) {
  return (
    <div role="status" aria-label={label}>
      {shape === 'rows' && Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-3 py-2.5">
          <Skeleton className="w-16 h-11 shrink-0" />
          <div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-2/5" /><Skeleton className="h-3 w-1/4" /></div>
        </div>
      ))}
      {shape === 'cards' && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3">
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="space-y-2"><Skeleton className="h-32" /><Skeleton className="h-3.5 w-3/4" /><Skeleton className="h-3 w-1/2" /></div>
          ))}
        </div>
      )}
      {shape === 'photos' && (
        <div className="flex flex-wrap gap-0.5">
          {Array.from({ length: count }, (_, i) => <Skeleton key={i} className={`h-44 grow ${['w-56', 'w-36', 'w-64', 'w-44'][i % 4]}`} />)}
        </div>
      )}
    </div>
  )
}
