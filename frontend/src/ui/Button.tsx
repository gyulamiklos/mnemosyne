import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { Icon, Spinner, type IconName } from './Icon'

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger'
export type ControlSize = 'sm' | 'md'

export const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'

const BASE = `inline-flex items-center justify-center shrink-0 rounded-lg font-medium whitespace-nowrap select-none
  transition-colors duration-150 disabled:opacity-45 disabled:cursor-default ${FOCUS}`
const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-action text-on-action enabled:hover:bg-action-hover',
  secondary: 'ui-secondary bg-raised text-ink border border-line enabled:hover:border-edge',
  quiet: 'text-soft enabled:hover:text-ink enabled:hover:bg-veil/8',
  danger: 'bg-red-700 text-on-fill enabled:hover:bg-red-600',
}
/** A button that is switched on: a filter with something in it, a privacy mark that is set. */
const ACTIVE = 'bg-brand-500/15 text-brand-300 border border-brand-500/50 enabled:hover:bg-brand-500/25'

interface Common extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: ButtonVariant
  size?: ControlSize
  /** Makes it a toggle button (aria-pressed). */
  active?: boolean
  ref?: Ref<HTMLButtonElement>
}

const look = (variant: ButtonVariant, active?: boolean) => active ? ACTIVE : VARIANT[variant]

export function Button({ variant = 'secondary', size = 'sm', icon, iconEnd, busy, active, disabled, className = '', children, ...rest }: Common & {
  icon?: IconName
  iconEnd?: IconName
  /** Works on it: a spinner, and no second click. */
  busy?: boolean
  children: ReactNode
}) {
  return (
    <button type="button" aria-pressed={active} aria-busy={busy || undefined} disabled={disabled || busy}
      className={`${BASE} ${look(variant, active)} ${size === 'sm' ? 'h-control-sm px-2.5 text-xs gap-1.5' : 'h-control px-3.5 text-sm gap-2'} ${className}`}
      {...rest}>
      {busy ? <Spinner /> : icon && <Icon name={icon} />}
      {children}
      {iconEnd && <Icon name={iconEnd} className="w-3.5 h-3.5 -mr-0.5" />}
    </button>
  )
}

/** Only an icon to see, so `label` is required: it is the tooltip and the name for a screen reader. */
export function IconButton({ icon, label, variant = 'quiet', size = 'sm', active, className = '', ...rest }: Common & {
  icon: IconName
  label: string
}) {
  return (
    <button type="button" title={label} aria-label={label} aria-pressed={active}
      className={`${BASE} ${look(variant, active)} ${size === 'sm' ? 'h-control-sm w-control-sm' : 'h-control w-control'} ${className}`}
      {...rest}>
      <Icon name={icon} className={size === 'sm' ? 'w-4 h-4' : 'w-[1.125rem] h-[1.125rem]'} />
    </button>
  )
}
