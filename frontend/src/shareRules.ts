/**
 * What the screens of a share profile know about its rules. Pure functions and tables.
 *
 * What a rule means is decided by the backend (`share_filter.py`, `share_decide.py`). It hands the
 * decisions about single records out among the rules; `keptAtHome` reads them there, and `rulesAlone`
 * takes them out again, so that saving the rules never touches a decision.
 */
import type { ShareContentKind, ShareKind, ShareOptions, ShareRule, ShareRules } from './types'

/** Which rules choose people, and which fields each takes. A rule that gains a parameter is
 *  changed here and in `share_filter.py`. */
export const RULE_FIELDS: Partial<Record<ShareRule['rule'], {
  person?: boolean; people?: boolean; generations?: boolean; steps?: boolean; text?: boolean
}>> = {
  common_line_with: { person: true },
  descendants_of:   { person: true, generations: true },
  ancestors_of:     { person: true, generations: true },
  relatives_of:     { person: true, steps: true },
  family_group_of:  { person: true },
  only_person:      { person: true },
  persons:          { people: true },
  surname:          { text: true },
  everyone:         {},
}
export const RULE_ORDER = Object.keys(RULE_FIELDS) as ShareRule['rule'][]

/** What can be held back of somebody who stays in the tree. */
export const CONTENT_KINDS: ShareContentKind[] = ['images', 'documents', 'events', 'notes']

const RECORD_RULES: ShareRule['rule'][] = ['images', 'documents', 'events', 'notes']

export const KIND_LABEL: Record<ShareKind, string> = {
  images: 'share.content.images', documents: 'share.content.documents', events: 'share.content.events',
  persons: 'share.people', notes: 'share.content.notes',
}

export const emptyRules = (): ShareRules => ({
  include: [{ rule: 'common_line_with', person_id: null }],
  exclude: [],
  closure: { spouses: true, parents_of_included: false },
  ask: {},
})

export const defaultOptions = (): ShareOptions => ({
  living_policy: 'redact',
  lifespan_years: 100,
  include_notes: true,
  include_sources: true,
  include_events: true,
  include_documents: true,
  include_images: true,
  include_faceless: true,
})

/** Whether the rule says enough to choose anybody. */
export function complete(rule: ShareRule): boolean {
  const fields = RULE_FIELDS[rule.rule] ?? {}
  if (fields.person) return rule.person_id != null
  if (fields.people) return !!rule.ids?.length
  return !fields.text || !!rule.value?.trim()
}

/** An exclusion that leaves the people themselves out, and not only something of theirs. */
export const leavesOutPeople = (rule: ShareRule) => (rule.content ?? ['persons']).includes('persons')

/** Exclusion rows that name items of this kind one by one, and leave them out whole. */
function namesItems(rule: ShareRule, kind: ShareKind): boolean {
  return rule.rule === kind && (kind !== 'persons' || leavesOutPeople(rule))
}
/** The same without holding back anything else: such a row is a decision, not a rule. */
const isDecision = (rule: ShareRule) =>
  RECORD_RULES.includes(rule.rule) || namesItems(rule, 'persons') && (rule.content ?? ['persons']).length === 1

/** The rules without the decisions. The server leaves the decisions as they are when it gets these. */
export function rulesAlone({ records: _, ...rules }: ShareRules): ShareRules {
  return {
    ...rules,
    include: (rules.include ?? []).filter(r => !RECORD_RULES.includes(r.rule)),
    exclude: (rules.exclude ?? []).filter(r => !isDecision(r)),
  }
}

export function keptAtHome(rules: ShareRules, kind: ShareKind): number[] {
  return [...new Set((rules.exclude ?? []).filter(r => namesItems(r, kind)).flatMap(r => r.ids ?? []))]
}

/** The people left out by name. */
export const leftOutByName = (rules: ShareRules) =>
  [...new Set((rules.exclude ?? []).filter(r => r.rule === 'persons' && isDecision(r)).flatMap(r => r.ids ?? []))]

export function keepAtHome(rules: ShareRules, kind: ShareKind, id: number): ShareRules {
  if (keptAtHome(rules, kind).includes(id)) return rules
  const exclude = [...(rules.exclude ?? [])]
  // Only a row that does nothing else: one that also names other material
  // would start to mean that for this item too.
  const at = exclude.findIndex(r => namesItems(r, kind) && isDecision(r))
  if (at >= 0) exclude[at] = { ...exclude[at], ids: [...(exclude[at].ids ?? []), id] }
  else exclude.push(kind === 'persons' ? { rule: kind, ids: [id], content: ['persons'] } : { rule: kind, ids: [id] })
  return { ...rules, exclude }
}

export function sendAfterAll(rules: ShareRules, kind: ShareKind, id: number): ShareRules {
  return {
    ...rules,
    exclude: (rules.exclude ?? []).flatMap(r => {
      if (!namesItems(r, kind) || !r.ids?.includes(id)) return [r]
      const ids = r.ids.filter(x => x !== id)
      return ids.length > 0 ? [{ ...r, ids }] : []
    }),
  }
}
