import { useEffect, useRef, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { IconButton } from './Button'
import { Icon, Spinner } from './Icon'

const TONE = { neutral: null, success: ['check', 'text-green-300'], danger: ['warning', 'text-red-300'] } as const

/**
 * A line at the bottom about something that goes on or has happened. It leaves by itself after
 * `duration`, but not under the pointer or the focus. An error gets no duration: it waits.
 */
export function Toast({ tone = 'neutral', busy, action, duration, onDismiss, dismissLabel, children }: {
  tone?: keyof typeof TONE
  busy?: boolean
  action?: ReactNode
  duration?: number
  onDismiss?: () => void
  dismissLabel?: string
  children: ReactNode
}) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  const dismiss = useRef(onDismiss)
  useEffect(() => { dismiss.current = onDismiss })
  useEffect(() => {
    if (!duration) return
    const id = setInterval(() => { if (!box.current?.matches(':hover, :focus-within')) dismiss.current?.() }, duration)
    return () => clearInterval(id)
  }, [duration])
  const mark = TONE[tone]
  return (
    <div ref={box} role={tone === 'danger' ? 'alert' : 'status'}
      className="pointer-events-auto max-w-[min(36rem,calc(100vw-2rem))] flex items-center gap-2.5 pl-4 pr-2 py-2 rounded-xl border border-edge bg-popover text-sm text-ink shadow-2xl">
      {busy ? <Spinner className="w-4 h-4 text-link" /> : mark && <Icon name={mark[0]} className={`w-4 h-4 ${mark[1]}`} />}
      <div className="min-w-0 break-words">{children}</div>
      {action}
      {onDismiss && <IconButton icon="close" label={dismissLabel ?? t('app.dismiss')} onClick={onDismiss} />}
    </div>
  )
}

/** Where toasts stand, one above the other. */
export function ToastStack({ children }: { children: ReactNode }) {
  return <div className="fixed bottom-4 inset-x-0 z-[700] flex flex-col items-center gap-2 pointer-events-none">{children}</div>
}
