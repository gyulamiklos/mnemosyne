import { useRef, type KeyboardEvent } from 'react'
import { useDateLocale } from '../SettingsContext'
import { FOCUS, type ControlSize } from './Button'
import { Icon, type IconName } from './Icon'

export interface SegmentOption<T extends string> {
  value: T
  label: string
  /** With an icon the label becomes its name and tooltip, unless `withText`. */
  icon?: IconName
  withText?: boolean
  title?: string
  count?: number
  tone?: 'warning'
}

/**
 * One of a few choices, all in sight. A radio group: Tab reaches the chosen one, the arrows move.
 * `track` is a compact switch in a toolbar, `plain` a row of filters that may wrap.
 */
export function Segmented<T extends string>({ label, value, options, onChange, variant = 'track', size = 'sm', disabled, className = '' }: {
  label: string
  value: T
  options: SegmentOption<T>[]
  onChange: (value: T) => void
  variant?: 'track' | 'plain'
  size?: ControlSize
  /** Only one of them is there now; the chosen one stays readable. */
  disabled?: boolean
  className?: string
}) {
  const dateLocale = useDateLocale()
  const group = useRef<HTMLDivElement>(null)
  function onKeyDown(e: KeyboardEvent) {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    const at = options.findIndex(o => o.value === value)
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : step ? (at + step + options.length) % options.length : -1
    if (to < 0 || disabled) return
    e.preventDefault()
    onChange(options[to].value)
    group.current?.querySelectorAll('button')[to]?.focus()
  }
  const track = variant === 'track'
  const none = !options.some(o => o.value === value)
  return (
    <div ref={group} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}
      className={`${track ? 'ui-track inline-flex shrink-0 rounded-lg bg-raised border border-line p-0.5 gap-0.5' : 'flex flex-wrap gap-1'} ${className}`}>
      {options.map((o, i) => {
        const on = o.value === value
        const iconOnly = !!o.icon && !o.withText
        const warm = o.tone === 'warning'
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} disabled={disabled && !on} tabIndex={on || (none && i === 0) ? 0 : -1}
            aria-label={iconOnly ? o.label : undefined} title={o.title ?? (iconOnly ? o.label : undefined)}
            onClick={() => onChange(o.value)}
            className={`inline-flex items-center justify-center gap-1.5 font-medium whitespace-nowrap transition-colors ${size === 'md' ? 'text-sm' : 'text-xs'} disabled:opacity-50 disabled:pointer-events-none ${FOCUS}
              ${track ? `${size === 'md' ? 'h-[calc(var(--spacing-control)-0.375rem)]' : 'h-[calc(var(--spacing-control-sm)-0.375rem)]'} rounded-md ${iconOnly ? 'px-1.5' : 'px-2.5'}` : `${size === 'md' ? 'h-control' : 'h-control-sm'} rounded-lg px-2.5`}
              ${on
                ? warm ? 'bg-amber-900/50 text-amber-300' : track ? 'bg-zinc-600 text-ink-strong' : 'bg-zinc-700 text-ink'
                : warm ? 'text-amber-400 hover:bg-amber-900/30' : 'text-soft hover:text-ink hover:bg-veil/8'}`}>
            {o.icon && <Icon name={o.icon} />}
            {!iconOnly && o.label}
            {o.count != null && <span className="tabular-nums font-normal">{o.count.toLocaleString(dateLocale)}</span>}
          </button>
        )
      })}
    </div>
  )
}
