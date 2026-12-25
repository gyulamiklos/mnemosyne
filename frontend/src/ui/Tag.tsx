import type { ReactNode } from 'react'
import { FOCUS } from './Button'
import { Icon, type IconName } from './Icon'

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

const TONE: Record<Tone, string> = {
  neutral: 'bg-raised text-soft border-line',
  accent: 'bg-brand-900/60 text-brand-300 border-brand-700/60',
  success: 'bg-green-900/50 text-green-300 border-green-800',
  warning: 'bg-amber-900/50 text-amber-300 border-amber-800',
  danger: 'bg-red-900/50 text-red-300 border-red-800',
}

/** A short fact about a thing. With `onClick` it is a button, with `onRemove` it has a cross. */
export function Tag({ tone = 'neutral', icon, title, onClick, onRemove, removeLabel, className = '', children }: {
  tone?: Tone
  icon?: IconName
  title?: string
  onClick?: () => void
  onRemove?: () => void
  removeLabel?: string
  className?: string
  children: ReactNode
}) {
  const cls = `inline-flex items-center gap-1 min-w-0 max-w-full h-[1.375rem] px-1.5 rounded border text-xs font-medium ${TONE[tone]} ${className}`
  const inner = <>{icon && <Icon name={icon} className="w-3 h-3" />}<span className="truncate">{children}</span></>
  if (onClick) return <button type="button" title={title} onClick={onClick} className={`${cls} transition-colors hover:border-edge ${FOCUS}`}>{inner}</button>
  return (
    <span title={title} className={cls}>
      {inner}
      {onRemove && (
        <button type="button" onClick={onRemove} title={removeLabel} aria-label={removeLabel}
          className={`-mr-1 p-0.5 rounded hover:bg-veil/14 ${FOCUS}`}><Icon name="close" className="w-3 h-3" /></button>
      )}
    </span>
  )
}
