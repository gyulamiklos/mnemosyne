import { useId, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes } from 'react'
import { FOCUS, type ControlSize } from './Button'
import { Icon } from './Icon'

/** What a control inside a Field needs, so that its label, hint and error belong to it. */
export interface FieldIds { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }

/** Label above, control, then the hint or the error. The label is always visible. */
export function Field({ label, hint, error, optional, className = '', children }: {
  label: string
  hint?: ReactNode
  error?: ReactNode
  /** The word for "optional" next to the label. */
  optional?: string
  className?: string
  children: (ids: FieldIds) => ReactNode
}) {
  const id = useId()
  const note = error ?? hint
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className="block mb-1 text-xs font-medium text-soft">
        {label}{optional && <span className="font-normal"> ({optional})</span>}
      </label>
      {children({ id, 'aria-describedby': note ? `${id}-note` : undefined, 'aria-invalid': error ? true : undefined })}
      {note && (
        <p id={`${id}-note`} className={`mt-1 text-xs flex items-start gap-1.5 ${error ? 'text-red-300' : 'text-soft'}`}>
          {error && <Icon name="warning" className="w-3.5 h-3.5 mt-px" />}<span className="min-w-0">{note}</span>
        </p>
      )}
    </div>
  )
}

const CONTROL = `w-full min-w-0 rounded-lg bg-raised border border-edge text-ink placeholder:text-soft transition-colors
  hover:border-soft disabled:opacity-45 disabled:hover:border-edge aria-invalid:border-danger
  focus:outline-2 focus:-outline-offset-1 focus:outline-focus`
const HEIGHT: Record<ControlSize, string> = { sm: 'h-control-sm text-xs', md: 'h-control text-sm' }

/** For a field with a list or mentions of its own, to look as the others do. */
export const FIELD = `${CONTROL} ${HEIGHT.md} px-2.5`
export const FIELD_SM = `${CONTROL} ${HEIGHT.sm} px-2.5`

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & { size?: ControlSize; ref?: Ref<HTMLInputElement> }

export function Input({ size = 'md', className = '', ...rest }: InputProps) {
  return <input className={`${CONTROL} ${HEIGHT[size]} px-2.5 ${className}`} {...rest} />
}

/** A search box without a visible label, so its name comes from `label`. Esc empties it. */
export function SearchField({ label, value, onChange, size = 'sm', className = '', ...rest }:
  Omit<InputProps, 'value' | 'onChange' | 'className'> & { label: string; value: string; onChange: (value: string) => void; className?: string }) {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <Icon name="search" className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-soft pointer-events-none" />
      <input type="search" value={value} onChange={e => onChange(e.target.value)} aria-label={label} placeholder={label}
        onKeyDown={e => { if (e.key === 'Escape' && value) { e.stopPropagation(); e.preventDefault(); onChange('') } }}
        className={`${CONTROL} ${HEIGHT[size]} pl-8 pr-2`} {...rest} />
    </div>
  )
}

/** The browser's own list, dressed as the other controls. */
export function Select({ size = 'sm', className = '', children, ...rest }:
  Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { size?: ControlSize }) {
  return (
    <span className={`relative inline-flex min-w-0 ${className}`}>
      <select className={`${CONTROL} ${HEIGHT[size]} appearance-none cursor-pointer pl-2.5 pr-7 truncate`} {...rest}>{children}</select>
      <Icon name="chevron-down" className="w-3.5 h-3.5 absolute right-2 top-1/2 -translate-y-1/2 text-soft pointer-events-none" />
    </span>
  )
}

export function Checkbox({ label, mixed = false, hideLabel, className = '', ...rest }:
  Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string; mixed?: boolean; hideLabel?: boolean }) {
  const box = (
    <input type="checkbox" aria-label={hideLabel ? label : undefined} ref={el => { if (el) el.indeterminate = mixed }}
      className={`ui-check w-4 h-4 shrink-0 rounded accent-action cursor-pointer disabled:cursor-default ${FOCUS} ${hideLabel ? className : ''}`} {...rest} />
  )
  if (hideLabel) return box
  return <label className={`inline-flex items-center gap-2 text-xs text-ink cursor-pointer select-none ${className}`}>{box}{label}</label>
}

/** On or off, with effect at once. */
export function Switch({ checked, onChange, label, disabled, className = '' }: {
  checked: boolean
  onChange: (value: boolean) => void
  label: ReactNode
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  return (
    <div className={`flex items-center gap-2.5 ${className}`}>
      <span id={id} onClick={() => { if (!disabled) onChange(!checked) }} className="text-xs text-ink cursor-pointer select-none">{label}</span>
      <button type="button" role="switch" aria-checked={checked} aria-labelledby={id} disabled={disabled} onClick={() => onChange(!checked)}
        className={`inline-flex items-center shrink-0 w-8 h-[1.125rem] rounded-full border transition-colors disabled:opacity-45 ${FOCUS}
          ${checked ? 'bg-action border-action' : 'bg-raised border-edge'}`}>
        <span className={`w-3 h-3 rounded-full transition-transform ${checked ? 'bg-on-action translate-x-4' : 'bg-soft translate-x-0.5'}`} />
      </button>
    </div>
  )
}
