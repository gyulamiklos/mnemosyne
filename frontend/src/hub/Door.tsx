/** What stands before the hub is open: signing in, an invitation, a link that does not work. */
import type { FormEvent, ReactNode } from 'react'
import { DoorMark } from './Mark'

export const DOOR_TITLE = 'mb-4 text-title font-semibold leading-tight tracking-[-0.01em] text-balance'

/** Before the door there are no photographs of the family, only the bust. On a phone the form is at the thumb. */
export function Door({ onSubmit, children }: { onSubmit?: (e: FormEvent) => void; children: ReactNode }) {
  const inner = 'w-full px-5 pb-[calc(1.25rem+var(--safe-bottom))] wide:my-auto wide:w-[32rem] wide:shrink-0 wide:px-16 wide:py-10'
  return (
    <main className="flex h-full flex-col overflow-y-auto wide:flex-row">
      <div className="grid flex-1 place-content-center justify-items-center gap-4 pt-[calc(1.5rem+var(--safe-top))] pb-6 text-link wide:bg-rail">
        <DoorMark />
      </div>
      {onSubmit ? <form onSubmit={onSubmit} noValidate className={inner}>{children}</form> : <div className={inner}>{children}</div>}
    </main>
  )
}
