/** The padlock that marks something private; `open` is its unlocked form. */
export default function LockIcon({ open = false, className = 'w-3.5 h-3.5' }: { open?: boolean; className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path strokeLinecap="round" d={open ? 'M7 11V7a5 5 0 019.9-1' : 'M7 11V7a5 5 0 0110 0v4'} />
    </svg>
  )
}
