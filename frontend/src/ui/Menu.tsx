import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react'
import { Button, IconButton } from './Button'
import { Icon, type IconName } from './Icon'
import { Popover } from './Popover'

export type MenuItem = {
  label: string
  icon?: IconName
  onSelect: () => void
  /** A second line, or the shortcut at the end of the line. */
  hint?: string
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  checked?: boolean
} | 'separator'

type Trigger =
  | ({ icon: IconName; iconOnly: true } & Pick<ComponentProps<typeof IconButton>, 'variant' | 'size' | 'disabled'>)
  | ({ icon?: IconName; iconOnly?: false } & Pick<ComponentProps<typeof Button>, 'variant' | 'size' | 'disabled' | 'busy'>)

/** A button with a list of actions. Arrows, Home, End and the first letter move; Esc closes. */
export function Menu({ label, items, align = 'end', ...trigger }: { label: string; items: MenuItem[]; align?: 'start' | 'end' } & Trigger) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  // The focus goes back first, so that a dialog opened by the item can return it to the button.
  const close = () => { button.current?.focus({ preventScroll: true }); setOpen(false) }
  const common = {
    ref: button, 'aria-haspopup': 'menu' as const, 'aria-expanded': open,
    onClick: () => setOpen(o => !o),
    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true) } },
  }
  return (
    <>
      {trigger.iconOnly
        ? <IconButton {...common} icon={trigger.icon} label={label} variant={trigger.variant} size={trigger.size} disabled={trigger.disabled} />
        : <Button {...common} icon={trigger.icon} iconEnd="chevron-down" variant={trigger.variant} size={trigger.size} disabled={trigger.disabled} busy={trigger.busy}>{label}</Button>}
      {open && <Popover anchor={button} onClose={() => setOpen(false)} align={align} label={label} role="menu"
        className="p-1 min-w-48 max-w-80"><MenuItems items={items} onDone={close} /></Popover>}
    </>
  )
}

function MenuItems({ items, onDone }: { items: MenuItem[]; onDone: () => void }) {
  const list = useRef<HTMLDivElement>(null)
  const rows = () => [...list.current!.querySelectorAll<HTMLButtonElement>('button:not([disabled])')]
  // The panel is placed after the first render; until then it is hidden and takes no focus.
  useEffect(() => { requestAnimationFrame(() => list.current && rows()[0]?.focus({ preventScroll: true })) }, [])

  function onKeyDown(e: KeyboardEvent) {
    const all = rows(), at = all.indexOf(document.activeElement as HTMLButtonElement)
    let to = -1
    if (e.key === 'ArrowDown') to = (at + 1) % all.length
    else if (e.key === 'ArrowUp') to = (at - 1 + all.length) % all.length
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = all.length - 1
    else if (e.key === 'Tab') { e.preventDefault(); return onDone() }
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey) {
      const starts = (b: HTMLButtonElement) => b.textContent!.trim().toLowerCase().startsWith(e.key.toLowerCase())
      to = all.findIndex((b, i) => i > at && starts(b))
      if (to < 0) to = all.findIndex(starts)
    }
    if (to < 0 || !all.length) return
    e.preventDefault()
    all[to].focus()
  }

  return (
    <div ref={list} onKeyDown={onKeyDown}>
      {items.map((item, i) => item === 'separator'
        ? <div key={i} role="separator" className="my-1 border-t border-line" />
        : (
          <button key={i} type="button" tabIndex={-1} disabled={item.disabled}
            role={item.checked == null ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.checked}
            onClick={() => { onDone(); item.onSelect() }}
            onMouseEnter={e => e.currentTarget.focus({ preventScroll: true })}
            className={`w-full flex items-center gap-2.5 min-h-control-sm px-2.5 py-1 rounded-lg text-left text-xs outline-none
              focus:bg-veil/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus disabled:opacity-45
              ${item.danger ? 'text-red-300' : 'text-ink'}`}>
            {item.icon && <Icon name={item.icon} className={`w-4 h-4 ${item.danger ? '' : 'text-soft'}`} />}
            <span className="flex-1 min-w-0">
              <span className="block">{item.label}</span>
              {item.hint && <span className="block text-soft">{item.hint}</span>}
            </span>
            {item.shortcut && <kbd className="font-sans text-soft">{item.shortcut}</kbd>}
            {item.checked && <Icon name="check" className="w-4 h-4 text-brand-300" />}
          </button>
        ))}
    </div>
  )
}
