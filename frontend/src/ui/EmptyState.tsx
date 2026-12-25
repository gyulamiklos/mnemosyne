import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

/** Nothing here yet, or nothing found: what would be here, and the one thing to do about it. */
export function EmptyState({ icon, title, hint, action, className = '' }: {
  icon?: IconName
  title: ReactNode
  hint?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={`flex flex-col items-center justify-center text-center px-6 py-16 ${className}`}>
      {icon && <Icon name={icon} className="w-9 h-9 mb-3 text-soft" />}
      <p className="text-sm font-medium text-ink">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-soft">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}
