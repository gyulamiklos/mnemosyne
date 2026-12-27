/**
 * Whether something is being written on a computer that is not saved yet. The editors are those of the
 * desktop app, each with a draft of its own that goes with the page, so Back waits for them (see
 * `holdBack` in route.ts). A phone does not need it: its forms keep what was typed (`useKept`).
 */
import { useEffect, useRef } from 'react'
import { hasUnsaved } from '../../ui/Editing'
import { useT } from '../../SettingsContext'
import { holdBack } from '../route'
import { say } from '../states'

/** Fields that write something. Those of a page outside a window search or filter it, except beside the tree. */
const WRITES = '.desk textarea, .desk aside :is(input, select), :is(.desk .fixed, body > .fixed:not(.hub-over)) :is(input, select, textarea)'

export function useHeldWhileWriting() {
  const t = useT(), fields = useRef<Element[]>([])
  useEffect(() => {
    const onInput = (e: Event) => {
      const field = e.target as Element
      if (field.matches(WRITES) && !field.matches('[type=search]') && !fields.current.includes(field)) fields.current = [...fields.current.filter(f => f.isConnected), field]
    }
    // A field is gone from the page once its editor is saved or closed.
    const writes = () => hasUnsaved() || fields.current.some(f => f.isConnected)
    const onLeave = (e: BeforeUnloadEvent) => { if (writes()) e.preventDefault() }
    addEventListener('input', onInput, { capture: true }); addEventListener('beforeunload', onLeave)
    const free = holdBack(() => { const held = writes(); if (held) say(t('hub.desk.unsaved')); return held })
    return () => { removeEventListener('input', onInput, { capture: true }); removeEventListener('beforeunload', onLeave); free() }
  }, [t])
}
