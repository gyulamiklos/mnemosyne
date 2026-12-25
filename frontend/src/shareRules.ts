/**
 * "Keep at home": single items added to, or taken off, a profile's exclusions.
 *
 * Pure functions over the rule set, so every screen that reviews an archive
 * writes the same shape. What a rule means is decided by the backend
 * (`share_filter.py`).
 */
import type { ShareRule, ShareRules } from './types'

export type ReviewKind = 'persons' | 'images' | 'documents' | 'events' | 'notes'

/** Exclusion rows that name items of this kind one by one, and leave them out whole. */
function namesItems(rule: ShareRule, kind: ReviewKind): boolean {
  if (rule.rule !== kind) return false
  return kind !== 'persons' || (rule.content ?? ['persons']).includes('persons')
}

export function keptAtHome(rules: ShareRules, kind: ReviewKind): number[] {
  return [...new Set((rules.exclude ?? []).filter(r => namesItems(r, kind)).flatMap(r => r.ids ?? []))]
}

export function keepAtHome(rules: ShareRules, kind: ReviewKind, id: number): ShareRules {
  if (keptAtHome(rules, kind).includes(id)) return rules
  const exclude = [...(rules.exclude ?? [])]
  // Only a row that does nothing else: one that also names other material
  // would start to mean that for this item too.
  const at = exclude.findIndex(r => namesItems(r, kind) && (r.content ?? ['persons']).length === 1)
  if (at >= 0) exclude[at] = { ...exclude[at], ids: [...(exclude[at].ids ?? []), id] }
  else exclude.push(kind === 'persons' ? { rule: kind, ids: [id], content: ['persons'] } : { rule: kind, ids: [id] })
  return { ...rules, exclude }
}

export function sendAfterAll(rules: ShareRules, kind: ReviewKind, id: number): ShareRules {
  return {
    ...rules,
    exclude: (rules.exclude ?? []).flatMap(r => {
      if (!namesItems(r, kind) || !r.ids?.includes(id)) return [r]
      const ids = r.ids.filter(x => x !== id)
      return ids.length > 0 ? [{ ...r, ids }] : []
    }),
  }
}
