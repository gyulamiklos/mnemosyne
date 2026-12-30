import { memo, useState, useRef, useMemo, useEffect, useLayoutEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { PersonFull, Relation } from '../types'
import { api } from '../api'
import { useAbilities, useArrangement } from '../abilities'
import { Button, Icon, IconButton } from '../ui'
import TreeExportModal from './TreeExportModal'
import { useSettings, displayPersonName, displayInitials, useT } from '../SettingsContext'

// ── Constants ─────────────────────────────────────────────────────────────────
import { onlyChildPath, spouseAnchor, treeGeometry, type TreeGeometry } from '../treeGeometry'
import { layoutBranches } from '../branchLayout'
import { assignGenerations, buildRelationMaps, treePeople, unfolded, WHOLE_TREE } from '../treePeople'
import { CASING, ribbons, STRAND, stations, strands, type Station } from '../lineStrands'
import { LineLetters, lineColour, RingAvatar, useLines } from '../lineMarks'
import type { FamilyLines } from '../familyLines'
import { withoutPrivate } from '../treePicture'

const NO_LINES: FamilyLines['of'] = new Map()

// ── Types ─────────────────────────────────────────────────────────────────────
interface LayoutNode {
  id: number
  person: PersonFull
  gen: number
  x: number
  y: number
}

type EdgeType = 'spouse' | 'couple-stem' | 'couple-bar' | 'child-drop' | 'child-single'
interface EdgeSpec { key: string; type: EdgeType; x1: number; y1: number; x2: number; y2: number; /** The two of a marriage. */ couple?: [number, number] }

/** Below this nobody can be read, and a pin shows where the person in the middle is. */
const FAR = 0.2

function clamp(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)) }

// ── Collapse helpers ───────────────────────────────────────────────────────────
function countSubtreeDescendants(rootId: number, childrenOf: Map<number, number[]>): number {
  let count = 0
  const queue = [...(childrenOf.get(rootId) ?? [])]
  const seen = new Set<number>()
  while (queue.length) {
    const id = queue.shift()!
    if (seen.has(id)) continue
    seen.add(id); count++
    for (const cid of childrenOf.get(id) ?? []) queue.push(cid)
  }
  return count
}

// ── Full proband layout ────────────────────────────────────────────────────────
function buildProbandLayout(
  probandId: number,
  allPersons: PersonFull[],
  allRelations: Relation[],
  rawVisible: Set<number>,
  collapsedIds: Set<number>,
  g: TreeGeometry,
): LayoutNode[] {
  const { NH, VG } = g
  const rawMaps    = buildRelationMaps(allRelations, rawVisible)
  const visibleIds = unfolded(probandId, rawVisible, collapsedIds, rawMaps)
  const maps       = buildRelationMaps(allRelations, visibleIds)
  const genMap     = assignGenerations(probandId, visibleIds, maps)
  const byId = new Map(allPersons.map(p => [p.id, p]))
  const toNodes = (xOf: Map<number, number>): LayoutNode[] => [...visibleIds].flatMap(id => {
    const person = byId.get(id), gen = genMap.get(id) ?? 0
    return person ? [{ id, person, gen, x: xOf.get(id) ?? 0, y: gen * (NH + VG) }] : []
  })
  return toNodes(layoutBranches({ probandId, visibleIds, maps, genMap, sexOf: id => byId.get(id)?.sex, geometry: g }))
}

function boundsOf(nodes: LayoutNode[], { NW, NH, PAD }: TreeGeometry) {
  if (!nodes.length) return { minX: 0, minY: 0, canvasW: 800, canvasH: 500 }
  const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y)
  const minX = Math.min(...xs) - NW / 2 - PAD
  const minY = Math.min(...ys) - NH / 2 - PAD
  return {
    minX, minY,
    canvasW: Math.max(...xs) + NW / 2 + PAD - minX,
    canvasH: Math.max(...ys) + NH / 2 + PAD - minY,
  }
}

const placesOf = (nodes: LayoutNode[], edges: EdgeSpec[], { minX, minY }: { minX: number; minY: number }, geometry: TreeGeometry) =>
  stations(nodes.map(n => ({ id: n.id, x: n.x - minX, y: n.y - minY })), edges.flatMap(e => e.couple ? [e.couple] : []), geometry)

function streamsOf(places: Map<number, Station>, relations: Relation[], of: FamilyLines['of'], geometry: TreeGeometry) {
  const parentsOf = new Map<number, number[]>()
  for (const r of relations) if (r.type === 'parent') parentsOf.set(r.person_b_id, [...(parentsOf.get(r.person_b_id) ?? []), r.person_a_id])
  return strands(places, parentsOf, of, geometry)
}

/** Somebody private who holds the picture together: a question mark, and nothing that is known of them. */
const withheld = ({ id }: PersonFull) => ({ id, name: '?', is_placeholder: true } as PersonFull)

// ── Edge drawing ───────────────────────────────────────────────────────────────
function buildEdges(nodes: LayoutNode[], relations: Relation[], groupRelations: Relation[], minX: number, minY: number, geometry: TreeGeometry): EdgeSpec[] {
  const { NH } = geometry
  const { reach, dy } = spouseAnchor(geometry)
  const nodeMap = new Map(nodes.map(n => [n.id, n]))
  const edges: EdgeSpec[] = []

  // Build child→parents from ALL group relations (for implicit spouse detection).
  // Using groupRelations (not just visible) ensures co-parents are linked even
  // when their shared children are not currently visible in the layout.
  const childParentsAll = new Map<number, number[]>()
  for (const r of groupRelations) {
    if (r.type !== 'parent') continue
    if (!childParentsAll.has(r.person_b_id)) childParentsAll.set(r.person_b_id, [])
    childParentsAll.get(r.person_b_id)!.push(r.person_a_id)
  }

  // Build child→parents from VISIBLE relations only (for parent-child edge drawing).
  const childParents = new Map<number, number[]>()
  for (const r of relations) {
    if (r.type !== 'parent') continue
    if (!childParents.has(r.person_b_id)) childParents.set(r.person_b_id, [])
    childParents.get(r.person_b_id)!.push(r.person_a_id)
  }

  // Spouse set: explicit + implicit co-parents — always from full group relations so that
  // co-parents without a visible shared child are still connected by the dashed line.
  const spouseSet = new Set<string>()
  for (const r of groupRelations) {
    if (r.type === 'spouse') spouseSet.add([r.person_a_id, r.person_b_id].sort().join('-'))
  }
  for (const [, parents] of childParentsAll) {
    for (let i = 0; i < parents.length; i++) {
      for (let j = i + 1; j < parents.length; j++) {
        spouseSet.add([parents[i], parents[j]].sort().join('-'))
      }
    }
  }

  // Spouse lines (explicit + implicit co-parents)
  for (const key of spouseSet) {
    const [aId, bId] = key.split('-').map(Number)
    const an = nodeMap.get(aId), bn = nodeMap.get(bId)
    if (!an || !bn) continue
    const leftN  = an.x <= bn.x ? an : bn
    const rightN = an.x <= bn.x ? bn : an
    const x1 = leftN.x  + reach - minX
    const x2 = rightN.x - reach - minX
    const y  = (leftN.y + rightN.y) / 2 + dy - minY
    if (x1 < x2) edges.push({ key: `sp-${key}`, type: 'spouse', x1, y1: y, x2, y2: y, couple: [aId, bId] })
  }

  // Parent-child edges grouped by couple

  const coupleMap = new Map<string, { parentIds: number[]; childIds: number[] }>()
  for (const [childId, parents] of childParents) {
    const key = [...parents].sort((a, b) => a - b).join(',')
    if (!coupleMap.has(key)) coupleMap.set(key, { parentIds: [...parents].sort((a, b) => a - b), childIds: [] })
    coupleMap.get(key)!.childIds.push(childId)
  }

  // Phase 1: collect geometry for all groups
  type GroupGeom = {
    parentIds: number[]; childIds: number[]
    parentNodes: LayoutNode[]; childNodes: LayoutNode[]
    junctionX: number; junctionY: number
    cardBottomY: number; firstChildY: number
    parentKey: string
  }
  const groups: GroupGeom[] = []

  for (const { parentIds, childIds } of coupleMap.values()) {
    const parentNodes = parentIds.map(id => nodeMap.get(id)).filter(Boolean) as LayoutNode[]
    const childNodes  = childIds.map(id => nodeMap.get(id)).filter(Boolean) as LayoutNode[]
    if (!parentNodes.length || !childNodes.length) continue

    let junctionX: number, junctionY: number
    if (parentNodes.length === 1) {
      const pn = parentNodes[0]
      junctionX = pn.x - minX
      junctionY = pn.y + NH / 2 - minY
    } else {
      const sorted = [...parentNodes].sort((a, b) => a.x - b.x)
      const leftP = sorted[0], rightP = sorted[sorted.length - 1]
      const spouseKey = [leftP.id, rightP.id].sort().join('-')
      if (spouseSet.has(spouseKey)) {
        junctionX = (leftP.x + rightP.x) / 2 - minX
        junctionY = parentNodes[0].y + dy - minY
      } else {
        junctionX = parentNodes.reduce((s, p) => s + p.x, 0) / parentNodes.length - minX
        junctionY = Math.max(...parentNodes.map(p => p.y)) + NH / 2 - minY
      }
    }

    groups.push({
      parentIds, childIds, parentNodes, childNodes,
      junctionX, junctionY,
      cardBottomY: Math.max(...parentNodes.map(p => p.y)) + NH / 2 - minY,
      firstChildY: Math.min(...childNodes.map(n => n.y - NH / 2 - minY)),
      parentKey: parentIds.join(','),
    })
  }

  // Phase 2: stagger barY within each generation tier so bars don't overlap visually
  const tierMap = new Map<string, GroupGeom[]>()
  for (const g of groups) {
    const tierKey = `${Math.round(g.cardBottomY)}-${Math.round(g.firstChildY)}`
    if (!tierMap.has(tierKey)) tierMap.set(tierKey, [])
    tierMap.get(tierKey)!.push(g)
  }

  for (const tierGroups of tierMap.values()) {
    tierGroups.sort((a, b) => a.junctionX - b.junctionX)
    const count = tierGroups.length
    tierGroups.forEach((g, i) => {
      const t = count === 1 ? 0.5 : (i + 1) / (count + 1)
      const barY = g.cardBottomY + (g.firstChildY - g.cardBottomY) * t

      if (g.childNodes.length === 1) {
        const cn = g.childNodes[0]
        edges.push({ key: `cs-${g.parentKey}-${cn.id}`, type: 'child-single',
          x1: g.junctionX, y1: g.junctionY, x2: cn.x - minX, y2: cn.y - NH / 2 - minY })
      } else {
        edges.push({ key: `stem-${g.parentKey}`, type: 'couple-stem',
          x1: g.junctionX, y1: g.junctionY, x2: g.junctionX, y2: barY })
        const minCX = Math.min(...g.childNodes.map(n => n.x - minX), g.junctionX)
        const maxCX = Math.max(...g.childNodes.map(n => n.x - minX), g.junctionX)
        edges.push({ key: `bar-${g.parentKey}`, type: 'couple-bar', x1: minCX, y1: barY, x2: maxCX, y2: barY })
        for (const cn of g.childNodes) {
          edges.push({ key: `drop-${g.parentKey}-${cn.id}`, type: 'child-drop',
            x1: cn.x - minX, y1: barY, x2: cn.x - minX, y2: cn.y - NH / 2 - minY })
        }
      }
    })
  }

  return edges
}

// ── People ────────────────────────────────────────────────────────────────────

/**
 * The size of a name under or beside a portrait: about 13 px on the screen while the tree is zoomed
 * out, but never so large that a given name is cut off. `height` is the room for the name and the
 * years, `letter` the width of an average letter of the font, in em.
 */
function nameSize(name: string, zoom: number, { min, max, rows, width, height, letter }: { min: number; max: number; rows: number; width: number; height: number; letter: number }) {
  const words = name.split(/\s+/)
  for (let size = clamp(Math.round(13 / zoom), min, max); size > min; size--) {
    const fits = Math.floor(width / (size * letter))
    let lines = 1, used = 0
    for (const w of words) {
      if (used && used + 1 + w.length > fits) { lines++; used = w.length } else used += (used ? 1 : 0) + w.length
    }
    // The name at a line height of 1.15, and one line of years a little smaller than the name.
    if (lines <= rows && words.every(w => w.length <= fits) && lines * size * 1.15 + size * 1.15 <= height) return size
  }
  return min
}

/**
 * The person as a print: the face as wide as the card, the name on the same sheet under it.
 * As the tree is zoomed out the name grows, and only the years stay with it.
 */
const PortraitCard = memo(function PortraitCard({ person, selected, isProband, zoom, face, width }: {
  person: PersonFull
  selected: boolean
  isProband: boolean
  zoom: number
  face: number
  width: number
}) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  const { nameOrder } = useSettings()
  const years = person.birth_year
    ? person.death_year ? `${person.birth_year}–${person.death_year}` : `* ${person.birth_year}`
    : null
  const photos = person.face_count > 0 ? t('treeView.photos', { n: person.face_count }) : null
  const name = displayPersonName(person, nameOrder)
  const tooltip = person.is_placeholder ? t('person.privatePerson')
    : [person.nickname ? `${name} „${person.nickname}”` : name, years, photos].filter(Boolean).join('\n')

  const changed = useAbilities().changed.has(person.id)
  const size = nameSize(name, zoom, { min: 16, max: 25, rows: 3, width: width - 16, height: 84, letter: 0.56 })
  const far = zoom < 0.7

  return (
    <button type="button" title={tooltip} aria-pressed={selected}
      className={`tree-print absolute inset-0 flex flex-col overflow-hidden rounded-lg text-left cursor-pointer ${person.is_placeholder ? 'border border-dashed border-edge' : 'bg-(--print) shadow-(--print-shadow)'}`}>
      <span className="relative block w-full shrink-0 bg-zinc-700" style={{ height: face }}>
        {person.thumbnail_face_id && !failed
          ? <img src={api.faceThumbnailUrl(person.thumbnail_face_id, 320)} alt="" draggable={false} className="w-full h-full object-cover" onError={() => setFailed(true)} />
          : <span aria-hidden="true" className="w-full h-full flex items-center justify-center text-[2.6rem] font-medium text-soft">{person.is_placeholder ? <Icon name="lock" className="w-10 h-10" /> : displayInitials(person)}</span>}
        <span className="on-photo absolute top-1.5 right-1.5 flex gap-1">
          {changed && <span data-changed className="p-1 rounded-md bg-black/75 text-white" title={t('hub.person.changed')}><Icon name="edit" /></span>}
          {person.is_private && <span className="on-photo p-1 rounded-md bg-black/70 text-amber-300" title={t('person.privateMark')}><Icon name="lock" /></span>}
          {isProband && <span className="p-1 rounded-md bg-action text-on-action" title={t('treeView.focusPerson')}><Icon name="star" /></span>}
        </span>
      </span>
      <span className="block w-full px-2 pt-1.5">
        {/* The padding keeps the accents of the first line, which the clamp would cut off. */}
        <span className={`font-semibold break-words text-ink ${!far && person.nickname ? 'line-clamp-2' : 'line-clamp-3'}`} style={{ fontSize: size, lineHeight: 1.15, paddingTop: '0.12em' }}>{name}</span>
        {!far && person.nickname && <span className="block text-[14px] leading-[18px] text-soft truncate">„{person.nickname}”</span>}
        {far
          ? years && <span className="block text-soft tabular-nums" style={{ fontSize: Math.max(14, size * 0.85), lineHeight: 1.2 }}>{years}</span>
          : (years || photos) && <span className="block text-[14px] leading-[18px] text-soft tabular-nums truncate">{[years, photos].filter(Boolean).join(' · ')}</span>}
      </span>
    </button>
  )
})

/**
 * The person as an oval portrait with a white edge, the name centred under it, and no card.
 * The name grows as the tree is zoomed out.
 */
const OvalPortrait = memo(function OvalPortrait({ person, selected, isProband, zoom, face, oval }: {
  person: PersonFull
  selected: boolean
  isProband: boolean
  zoom: number
  face: number
  oval: number
}) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  const { nameOrder } = useSettings()
  const years = person.birth_year
    ? person.death_year ? `${person.birth_year}–${person.death_year}` : `* ${person.birth_year}`
    : null
  const photos = person.face_count > 0 ? t('treeView.photos', { n: person.face_count }) : null
  const name = displayPersonName(person, nameOrder)
  const tooltip = person.is_placeholder ? t('person.privatePerson')
    : [person.nickname ? `${name} „${person.nickname}”` : name, years, photos].filter(Boolean).join('\n')
  const size = nameSize(name, zoom, { min: 17, max: 25, rows: 2, width: 200, height: 86, letter: 0.54 })
  const far = zoom < 0.7

  return (
    <button type="button" title={tooltip} aria-pressed={selected}
      className="tree-oval absolute inset-0 flex flex-col items-center text-center cursor-pointer outline-none!">
      <span className="tree-mount relative block shrink-0" style={{ height: face, width: oval }}>
        <span className="block w-full h-full rounded-[50%] overflow-hidden bg-zinc-700">
          {person.thumbnail_face_id && !failed
            ? <img src={api.faceThumbnailUrl(person.thumbnail_face_id, 320)} alt="" draggable={false} className="w-full h-full object-cover" onError={() => setFailed(true)} />
            : <span aria-hidden="true" className="w-full h-full flex items-center justify-center font-display text-[2.2rem] text-soft">{person.is_placeholder ? <Icon name="lock" className="w-9 h-9" /> : displayInitials(person)}</span>}
        </span>
        {(isProband || person.is_private) && (
          <span className="absolute bottom-0 -right-1 flex gap-1">
            {person.is_private && <span className="p-1 rounded-full bg-sheet border border-edge text-amber-300" title={t('person.privateMark')}><Icon name="lock" /></span>}
            {isProband && <span className="p-1 rounded-full bg-action text-on-action" title={t('treeView.focusPerson')}><Icon name="star" /></span>}
          </span>
        )}
      </span>
      <span className="block w-full pt-2">
        <span className={`tree-name font-display font-medium break-words text-ink ${far || person.nickname ? 'line-clamp-2' : 'line-clamp-3'}`} style={{ fontSize: size, lineHeight: 1.15, paddingBottom: '0.1em' }}>{name}</span>
        {!far && person.nickname && <span className="block text-[14px] leading-[18px] text-soft truncate">„{person.nickname}”</span>}
        {years && <span className="block text-soft tabular-nums" style={{ fontSize: Math.max(14, size * 0.9), lineHeight: 1.25 }}>{years}</span>}
      </span>
    </button>
  )
})

/**
 * The person as a station on the lines: a round portrait with its ring, the name on the outer side.
 * The name grows as the tree is zoomed out, as far as its longest word leaves room.
 */
const StationPerson = memo(function StationPerson({ person, selected, isProband, zoom, label, geometry }: {
  person: PersonFull
  selected: boolean
  isProband: boolean
  zoom: number
  label: Station['label']
  geometry: TreeGeometry
}) {
  const t = useT()
  const { nameOrder } = useSettings()
  const own = useLines()?.of.get(person.id) ?? []
  const years = person.birth_year
    ? person.death_year ? `${person.birth_year}–${person.death_year}` : `* ${person.birth_year}`
    : null
  const photos = person.face_count > 0 ? t('treeView.photos', { n: person.face_count }) : null
  const name = displayPersonName(person, nameOrder)
  const tooltip = person.is_placeholder ? t('person.privatePerson')
    : [person.nickname ? `${name} „${person.nickname}”` : name, years, photos].filter(Boolean).join('\n')
  const room = geometry.NW - geometry.NH - 10
  const size = nameSize(name, zoom, { min: 15, max: 22, rows: 3, width: room, height: geometry.NH, letter: 0.6 })

  return (
    <button type="button" title={tooltip} aria-pressed={selected}
      className={`tree-station absolute inset-0 flex items-center gap-2.5 cursor-pointer outline-none! ${label === 'left' ? 'flex-row-reverse text-right' : 'text-left'}`}>
      <span className="station-face relative shrink-0 rounded-full bg-page">
        <RingAvatar person={person} size={geometry.NH} />
        {(isProband || person.is_private) && (
          <span className={`absolute -bottom-1 flex gap-1 ${label === 'left' ? '-left-1' : '-right-1'}`}>
            {person.is_private && <span className="p-1 rounded-full bg-sheet border border-edge text-amber-300" title={t('person.privateMark')}><Icon name="lock" /></span>}
            {isProband && <span className="p-1 rounded-full bg-action text-on-action" title={t('treeView.focusPerson')}><Icon name="star" /></span>}
          </span>
        )}
      </span>
      <span className="station-label block min-w-0 flex-1">
        <span className="line-clamp-3 font-semibold text-ink break-words" style={{ fontSize: size, lineHeight: 1.12 }}>{name}</span>
        <span className={`flex flex-wrap gap-x-1.5 text-soft tabular-nums ${label === 'left' ? 'justify-end' : ''}`} style={{ fontSize: clamp(size * 0.88, 13, 17), lineHeight: 1.2 }}>
          {years && <span className="whitespace-nowrap">{years}</span>}<LineLetters lines={own} />
        </span>
      </span>
    </button>
  )
})

/** The tools of the tree in one place: how much of it, how large, and what to do with it. */
function TreeTools({ zoom, onZoom, onActualSize, onFit, onExport, pinned, onPin, ancestors, onAncestors, descendants, onDescendants, sides, onSides, whole, onWhole }: {
  zoom: number
  onZoom: (factor: number) => void
  onActualSize: () => void
  onFit: () => void
  /** Nothing: it cannot be saved as a picture here. */
  onExport?: () => void
  pinned: boolean
  /** Nothing: the person it opens on is chosen elsewhere. */
  onPin?: () => void
  ancestors: number
  onAncestors: (step: 1 | -1) => void
  descendants: number
  onDescendants: (step: 1 | -1) => void
  sides: number
  onSides: (step: 1 | -1) => void
  whole: boolean
  onWhole: () => void
}) {
  const t = useT()
  const depth = (label: string, value: number, onStep: (step: 1 | -1) => void, { least = 1, less = t('treeView.lessOf', { what: label }), more = t('treeView.moreOf', { what: label }), tip }: { least?: number; less?: string; more?: string; tip?: string } = {}) => (
    <span role="group" aria-label={label} title={tip} className="flex items-center">
      <span className="pl-2 pr-1 text-xs text-soft">{label}</span>
      <IconButton icon="minus" label={less} onClick={() => onStep(-1)} disabled={value <= least} />
      <span className="w-4 text-center text-xs font-medium tabular-nums">{value}</span>
      <IconButton icon="plus" label={more} onClick={() => onStep(1)} disabled={value >= 6} />
    </span>
  )
  return (
    <div role="group" aria-label={t('ui.tools')} className="tree-bar ml-auto pointer-events-auto flex flex-wrap items-center justify-end gap-x-1 @2xl:gap-x-3 gap-y-1 p-1 rounded-xl bg-popover shadow-xl">
      <span className="flex flex-wrap items-center justify-end">
        {/* In the whole tree there is nothing to count. */}
        {!whole && <>
          {depth(t('treeView.ancestors'), ancestors, onAncestors)}
          {depth(t('treeView.descendants'), descendants, onDescendants)}
          {depth(t('treeView.lateral'), sides, onSides, { least: 0, less: t('treeView.lateralLess'), more: t('treeView.lateralMore'), tip: t('treeView.lateralTip') })}
        </>}
      </span>
      <span className="flex items-center">
        <Button variant="quiet" title={whole ? undefined : t('treeView.wholeTitle')} onClick={onWhole}>{t(whole ? 'hub.tree.near' : 'hub.tree.whole')}</Button>
        <IconButton icon="minus" label={t('treeView.zoomOut')} onClick={() => onZoom(0.8)} />
        <Button variant="quiet" title={t('treeView.actualSize')} onClick={onActualSize} className="min-w-13 px-1! tabular-nums">{Math.round(zoom * 100)}%</Button>
        <IconButton icon="plus" label={t('treeView.zoomIn')} onClick={() => onZoom(1.2)} />
        <Button variant="quiet" onClick={onFit}>{t('treeView.reset')}</Button>
      </span>
      {(onPin || onExport) && <span className="flex items-center">
        {onPin && <IconButton icon="pin" active={pinned} label={pinned ? t('treeView.unpinProbandTitle') : t('treeView.pinProbandTitle')} onClick={onPin} />}
        {onExport && <Button variant="quiet" icon="download" title={t('treeView.exportTitle')} onClick={onExport}>{t('treeView.export')}</Button>}
      </span>}
    </div>
  )
}

// ── TreeView ───────────────────────────────────────────────────────────────────
export default function TreeView({
  persons,
  relations,
  selectedId,
  onSelect,
  onClear,
}: {
  persons: PersonFull[]
  relations: Relation[]
  selectedId: number | null
  onSelect: (id: number) => void
  /** A click on the empty table. */
  onClear?: () => void
}) {
  const { nameOrder } = useSettings()
  const can = useAbilities()
  const t = useT()
  const geometry = treeGeometry(useArrangement())
  const { NW, NH, face, oval, station } = geometry
  const lines = useLines()
  const containerRef = useRef<HTMLDivElement>(null)
  const toolsRef = useRef<HTMLDivElement>(null)
  /** How far the middle of the tree is from the middle of the window, and how large the tree is drawn. */
  const [{ pan, zoom }, setView] = useState({ pan: { x: 0, y: 0 }, zoom: 1 })
  const dragOrigin = useRef<{ mx: number; my: number; px: number; py: number } | null>(null)
  const isDragging = useRef(false)

  const [ownFocus,        setOwnFocus]        = useState<number | null>(null)
  // The person the tree stands around. Where the four lines have their colours, tree and lines share one start.
  const probandId = lines ? lines.start?.id ?? null : ownFocus
  const setProbandId = lines ? lines.startFrom : setOwnFocus
  const [ancestorDepth,   setAncestorDepth]   = useState(3)
  const [descendantDepth, setDescendantDepth] = useState(3)
  const [lateralDepth,    setLateralDepth]    = useState(1)
  const [whole,           setWhole]           = useState(false)
  const [collapsedIds,    setCollapsedIds]    = useState<Set<number>>(new Set())
  const [exportOpen,      setExportOpen]      = useState(false)
  const [activeSpouseOf,  setActiveSpouseOf]  = useState<Map<number, number>>(new Map())
  /** What the close family gets back after the whole tree. */
  const near = useRef({ collapsed: new Set<number>(), zoom: 1 })

  // ── Pinned proband ──────────────────────────────────────────────────────────
  // The person the tree opens on. Stored per project, because person ids are
  // database ids that would otherwise collide across projects.
  // Same query key as ProjectSwitcher, which is mounted in the header for the
  // whole session — the id is already cached, so the pin applies on the first
  // render instead of snapping the tree over after a round-trip.
  const { data: projects = [] } = useQuery({
    queryKey: ['projects'],
    queryFn: api.project.list,
    staleTime: 10_000,
  })
  const activeProject = projects.find(p => p.is_active)
  const pinKey = activeProject ? `mnemosyne_default_proband_${activeProject.id}` : null
  const [pinnedProbandId, setPinnedProbandId] = useState<number | null>(null)

  // The pin lives in project.json, not localStorage: it belongs to the project
  // rather than to one browser profile, it survives an auto-update with the
  // rest of `projects/`, and the AI assistant reads it server-side to know who
  // "I" refers to. Any value left in localStorage is migrated once, then dropped.
  useEffect(() => {
    if (!activeProject || !pinKey) return
    const stored = activeProject.default_proband_id ?? null
    const legacy = localStorage.getItem(pinKey)
    if (stored == null && legacy) {
      const id = Number(legacy)
      setPinnedProbandId(id)
      api.project.setDefaultProband(activeProject.id, id)
        .then(() => localStorage.removeItem(pinKey))
        .catch(() => { /* keep the local value so the next load retries */ })
      return
    }
    if (legacy) localStorage.removeItem(pinKey)
    setPinnedProbandId(stored)
  }, [activeProject?.id, activeProject?.default_proband_id, pinKey])

  // Auto-set proband when selection changes
  useEffect(() => {
    if (selectedId !== null) setOwnFocus(selectedId)
  }, [selectedId])

  // Reset collapse + active-spouse selection when proband changes
  useEffect(() => { setCollapsedIds(new Set()); setActiveSpouseOf(new Map()); near.current.collapsed = new Set() }, [probandId])

  // Full children map for collapse count (uses all relations, not just visible)
  const fullChildrenOf = useMemo(() => {
    const m = new Map<number, number[]>()
    for (const r of relations) {
      if (r.type !== 'parent') continue
      if (!m.has(r.person_a_id)) m.set(r.person_a_id, [])
      m.get(r.person_a_id)!.push(r.person_b_id)
    }
    return m
  }, [relations])

  // All explicit spouse lists (unfiltered) — used to detect multi-spouse persons
  const fullSpousesOf = useMemo(() => {
    const m = new Map<number, number[]>()
    for (const r of relations) {
      if (r.type !== 'spouse') continue
      if (!m.has(r.person_a_id)) m.set(r.person_a_id, [])
      m.get(r.person_a_id)!.push(r.person_b_id)
      if (!m.has(r.person_b_id)) m.set(r.person_b_id, [])
      m.get(r.person_b_id)!.push(r.person_a_id)
    }
    return m
  }, [relations])

  // Pinned choice wins over the arbitrary "first in the list" fallback, but an
  // explicit in-session selection still wins over both. Validate against the
  // loaded set so a pin left over from a deleted person degrades gracefully.
  const pinnedIsPresent = pinnedProbandId != null && persons.some(p => p.id === pinnedProbandId)
  const firstNamed = persons.find(p => !p.is_placeholder) ?? persons[0]
  const effectiveProbandId =
    (lines && !persons.some(p => p.id === probandId) ? null : probandId) ?? (pinnedIsPresent ? pinnedProbandId : null) ?? firstNamed?.id ?? null

  const probandIsPinned = effectiveProbandId != null && effectiveProbandId === pinnedProbandId

  const qc = useQueryClient()

  async function toggleProbandPin() {
    if (!activeProject || effectiveProbandId == null) return
    const next = probandIsPinned ? null : effectiveProbandId
    setPinnedProbandId(next)              // optimistic — the pin should feel instant
    try {
      await api.project.setDefaultProband(activeProject.id, next)
      qc.invalidateQueries({ queryKey: ['projects'] })
    } catch {
      setPinnedProbandId(probandIsPinned ? effectiveProbandId : null)   // roll back
    }
  }

  // Direct ancestor set — collapse is forbidden on these to prevent tree collapse
  const directAncestorIds = useMemo(() => {
    if (!effectiveProbandId) return new Set<number>()
    const ids = new Set<number>()
    const queue = [effectiveProbandId]
    while (queue.length) {
      const id = queue.shift()!
      for (const r of relations) {
        if (r.type === 'parent' && r.person_b_id === id && !ids.has(r.person_a_id)) {
          ids.add(r.person_a_id)
          queue.push(r.person_a_id)
        }
      }
    }
    return ids
  }, [effectiveProbandId, relations])

  const people = useMemo(() => effectiveProbandId && persons.length
    ? treePeople(effectiveProbandId, new Set(persons.map(p => p.id)), relations, whole ? WHOLE_TREE : { ancestors: ancestorDepth, descendants: descendantDepth, lateral: lateralDepth }, activeSpouseOf)
    : null, [effectiveProbandId, persons, relations, whole, ancestorDepth, descendantDepth, lateralDepth, activeSpouseOf])

  const nodes = useMemo(() => effectiveProbandId && people
    ? buildProbandLayout(effectiveProbandId, persons, relations, people.ids, collapsedIds, geometry)
    : [], [effectiveProbandId, people, persons, relations, collapsedIds, geometry])

  const nodeMap = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes])

  const layoutRelations = useMemo(() => {
    const vis = new Set(nodes.map(n => n.id))
    return relations.filter(r => vis.has(r.person_a_id) && vis.has(r.person_b_id))
  }, [nodes, relations])

  const bounds = useMemo(() => boundsOf(nodes, geometry), [nodes, geometry])

  const edges = useMemo(
    () => buildEdges(nodes, layoutRelations, relations, bounds.minX, bounds.minY, geometry),
    [nodes, layoutRelations, relations, bounds, geometry],
  )

  // The look with the four lines: where each portrait stands, and the streams between them.
  const places = useMemo(() => station ? placesOf(nodes, edges, bounds, geometry) : undefined, [station, nodes, bounds, edges, geometry])
  const streams = useMemo(() => places && streamsOf(places, layoutRelations, lines?.of ?? NO_LINES, geometry), [places, layoutRelations, lines, geometry])

  /** What the picture shows: the tree of the screen without private people, everybody else where they stand. */
  const picture = useMemo(() => {
    if (!exportOpen) return null
    const { gone, unknown } = withoutPrivate(nodes.map(n => n.id), new Set(nodes.filter(n => n.person.is_private).map(n => n.id)), relations)
    if (!gone.size && !unknown.size) return { nodes, edges, bounds, places, streams, leftOut: false }
    const shown = nodes.filter(n => !gone.has(n.id)).map(n => unknown.has(n.id) ? { ...n, person: withheld(n.person) } : n)
    const theirs = layoutRelations.filter(r => !gone.has(r.person_a_id) && !gone.has(r.person_b_id)), around = boundsOf(shown, geometry)
    const drawn = buildEdges(shown, theirs, relations, around.minX, around.minY, geometry)
    const at = station ? placesOf(shown, drawn, around, geometry) : undefined
    return { nodes: shown, edges: drawn, bounds: around, places: at, streams: at && streamsOf(at, theirs, lines?.of ?? NO_LINES, geometry), leftOut: true }
  }, [exportOpen, nodes, edges, bounds, places, streams, relations, layoutRelations, station, lines, geometry])

  /** The window without the tools at its foot, which take more than one row where it is narrow. */
  function room() {
    const { width, height } = containerRef.current!.getBoundingClientRect()
    const tools = (toolsRef.current?.offsetHeight ?? 36) + 24
    return { width, height: height - tools, tools }
  }

  /** The size at which everybody is in the window. Only a tree somebody made large gets smaller than 0.15. */
  function fitting() {
    const { width, height } = room()
    // The padding of the picture is margin enough.
    return clamp(Math.min(width / bounds.canvasW, height / bounds.canvasH), whole || lateralDepth > 1 ? 0.001 : 0.15, 1.2)
  }

  function resetView() {
    if (!containerRef.current || !nodes.length) return
    setView({ zoom: fitting(), pan: { x: 0, y: -room().tools / 2 } })
  }

  /** Where somebody stands, from the middle of the tree. */
  function fromMiddle(id: number | null) {
    const node = id === null ? undefined : nodeMap.get(id)
    return node && { x: node.x - bounds.minX - bounds.canvasW / 2, y: node.y - bounds.minY - bounds.canvasH / 2 }
  }

  /**
   * Somebody comes to the middle, but only as far as the tree reaches: no empty window on one side
   * while relatives are cut off on the other.
   */
  function centre(id: number | null, scale: number) {
    const at = fromMiddle(id)
    if (!at) return
    const { width, height, tools } = room()
    const overX = Math.max(0, (bounds.canvasW * scale - width) / 2), overY = Math.max(0, (bounds.canvasH * scale - height) / 2)
    setView({ zoom: scale, pan: { x: clamp(-at.x * scale, -overX, overX), y: clamp(-at.y * scale, -overY, overY) - tools / 2 } })
  }

  /** Larger or smaller around a point of the window, given from its middle: what is there stays there. */
  function zoomBy(factor: number, point: { x: number; y: number }) {
    moved.current = true
    const least = Math.min(0.15, fitting())
    setView(v => {
      // From far away the steps are twice as large, or a large tree takes too many of them.
      const next = clamp(v.zoom * (v.zoom < FAR ? factor ** 2 : factor), least, 3), by = next / v.zoom
      return { zoom: next, pan: { x: point.x - (point.x - v.pan.x) * by, y: point.y - (point.y - v.pan.y) * by } }
    })
  }

  /** The buttons zoom around the person in the middle of the tree while they are in sight, else around the middle of the window. */
  function zoomStep(factor: number) {
    const { width, height, tools } = room(), at = fromMiddle(selectedId ?? effectiveProbandId)
    const x = pan.x + (at?.x ?? Infinity) * zoom, y = pan.y + (at?.y ?? Infinity) * zoom
    const inSight = Math.abs(x) < width / 2 && y > -(height + tools) / 2 && y < (height - tools) / 2
    zoomBy(factor, inSight ? { x, y } : { x: 0, y: -tools / 2 })
  }

  const turned = useRef(false)
  function toggleWhole() {
    turned.current = true; moved.current = false
    if (whole) setCollapsedIds(near.current.collapsed)
    else { near.current = { collapsed: collapsedIds, zoom }; setCollapsedIds(new Set()) }
    setWhole(!whole)
  }

  useEffect(() => { resetView() }, []) // eslint-disable-line

  // Portraits: the whole tree stays fitted to the window, while the people and then their relations
  // arrive and when the window changes, until the user moves it or chooses somebody.
  const moved = useRef(false)
  const drawn = nodes.length > 0
  const fit = useRef(resetView)
  useLayoutEffect(() => { fit.current = () => { if (!moved.current && !selectedId) resetView() } })
  // Back at the pinned person the tree is shown whole again, wherever it was moved before.
  useLayoutEffect(() => { if (station && !selectedId) moved.current = false }, [station, selectedId, effectiveProbandId])
  // More or fewer people move the middle of the tree. Where it is not fitted again, the person it stands
  // around keeps their place in the window.
  const stood = useRef<{ id: number | null; geometry: typeof geometry; at: { x: number; y: number } }>(undefined)
  useLayoutEffect(() => {
    const before = stood.current, at = fromMiddle(effectiveProbandId)
    stood.current = at && { id: effectiveProbandId, geometry, at }
    if (turned.current) {
      turned.current = false
      if (whole || !selectedId) resetView()
      else centre(selectedId, Math.max(near.current.zoom, 0.44))
    } else if (!moved.current && !selectedId) resetView()
    else if (at && before?.id === effectiveProbandId && before.geometry === geometry) {
      setView(v => ({ ...v, pan: { x: v.pan.x + (before.at.x - at.x) * v.zoom, y: v.pan.y + (before.at.y - at.y) * v.zoom } }))
    }
  }, [bounds, whole]) // eslint-disable-line
  useEffect(() => {
    if (!drawn) return
    const resized = new ResizeObserver(() => fit.current())
    resized.observe(containerRef.current!)
    return () => resized.disconnect()
  }, [drawn])
  // The names grow as far as 0.44, so they stay readable.
  useEffect(() => { centre(selectedId, Math.max(zoom, 0.44)) }, [geometry, selectedId, effectiveProbandId]) // eslint-disable-line

  if (!nodes.length) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-2">
        <Icon name="tree" className="w-9 h-9 text-soft" />
        <p className="text-zinc-500 text-sm">{t('treeView.empty')}</p>
      </div>
    )
  }

  const { minX, minY, canvasW, canvasH } = bounds
  /** Outside these the names have their largest and smallest size, so a card that stays the same is not drawn again: in a tree of a thousand every move of the wheel waited for it. */
  const cardZoom = clamp(zoom, 0.5, 0.9)
  /** The small handles at a card keep a size that can be hit. */
  const handle = zoom < 0.8 ? 1.5 : 1
  /** Thin lines keep their width on the screen. */
  const line = oval ? clamp(1.25 / zoom, 1.25, 3) : 2.5

  return (
    <div
      ref={containerRef}
      className="relative overflow-hidden bg-transparent select-none"
      style={{ height: '100%', cursor: dragOrigin.current ? 'grabbing' : 'grab' }}
      onMouseDown={e => {
        if ((e.target as HTMLElement).closest('[data-node], [data-tools]')) return
        dragOrigin.current = { mx: e.clientX, my: e.clientY, px: pan.x, py: pan.y }
        isDragging.current = false
      }}
      onMouseMove={e => {
        if (!dragOrigin.current) return
        isDragging.current = true; moved.current = true
        const { px, py, mx, my } = dragOrigin.current
        setView(v => ({ ...v, pan: { x: px + e.clientX - mx, y: py + e.clientY - my } }))
      }}
      onMouseUp={() => {
        if (dragOrigin.current && !isDragging.current) onClear?.()
        dragOrigin.current = null; isDragging.current = false
      }}
      onMouseLeave={() => { dragOrigin.current = null; isDragging.current = false }}
      onWheel={e => {
        e.preventDefault()
        const { left, top, width, height } = containerRef.current!.getBoundingClientRect()
        zoomBy(e.deltaY > 0 ? 0.9 : 1.1, { x: e.clientX - left - width / 2, y: e.clientY - top - height / 2 })
      }}
    >
        <div data-tools className="@container absolute bottom-3 inset-x-3 z-30 pointer-events-none cursor-default">
         <div ref={toolsRef} className="flex flex-wrap items-end justify-end @2xl:justify-between gap-x-4 gap-y-2">
          {/* Where the lines have their colours, the key stands above the tree. Elsewhere it is there only where it fits beside the tools. */}
          {!station && <p className={`hidden @min-[1170px]:flex items-center gap-4 h-9 px-3 rounded-xl bg-popover shadow-xl text-xs text-soft`}>
            <span className="flex items-center gap-1.5"><svg width="22" height="8" aria-hidden="true"><path d="M0 4h22" stroke="var(--tree-descent)" strokeWidth={oval ? 1.25 : 2} /></svg>{t('treeView.legendParent')}</span>
            <span className="flex items-center gap-1.5"><svg width="22" height="8" aria-hidden="true">{oval ? <path d="M0 2.5h22M0 5.5h22" stroke="var(--tree-marriage)" strokeWidth="1.25" /> : <path d="M0 4h22" stroke="var(--tree-marriage)" strokeWidth="3" strokeDasharray="4 3" />}</svg>{t('treeView.legendSpouse')}</span>
            <span className="hidden @min-[1430px]:inline">{t('treeView.dragHint')}</span>
          </p>}
          <TreeTools zoom={zoom} onZoom={zoomStep}
            onActualSize={() => { moved.current = true; centre(selectedId ?? effectiveProbandId, 1) }}
            onFit={() => { moved.current = false; resetView() }} onExport={can.transfer ? () => setExportOpen(true) : undefined} pinned={probandIsPinned} onPin={can.project ? toggleProbandPin : undefined}
            ancestors={ancestorDepth} onAncestors={d => setAncestorDepth(n => clamp(n + d, 1, 6))}
            descendants={descendantDepth} onDescendants={d => setDescendantDepth(n => clamp(n + d, 1, 6))}
            sides={lateralDepth} onSides={d => setLateralDepth(n => clamp(n + d, 0, 6))} whole={whole} onWhole={toggleWhole} />
         </div>
        </div>

      <div style={{
        position: 'absolute', left: '50%', top: '50%',
        width: canvasW, height: canvasH,
        transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) scale(${zoom})`,
        transformOrigin: 'center',
      }}>
        <svg className="absolute inset-0 pointer-events-none" width={canvasW} height={canvasH} overflow="visible">
          {edges.map(e => {
            if (places) {
              const [a, b] = e.couple ?? []
              if (a === undefined || b === undefined) return null
              return <line key={e.key} x1={places.get(a)!.x} y1={places.get(a)!.y} x2={places.get(b)!.x} y2={places.get(b)!.y} stroke="var(--tree-marriage)" strokeWidth={3} />
            }
            switch (e.type) {
              case 'spouse':
                // The double line of a printed family tree.
                if (oval) return <path key={e.key} d={`M${e.x1} ${e.y1 - 2.5}H${e.x2}M${e.x1} ${e.y1 + 2.5}H${e.x2}`} stroke="var(--tree-marriage)" strokeWidth={line} />
                return <line key={e.key} x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2}
                  stroke="var(--tree-marriage)" strokeWidth={3} strokeDasharray="4 3" opacity={0.85} />
              case 'couple-stem':
              case 'couple-bar':
              case 'child-drop':
                return <line key={e.key} x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2}
                  stroke="var(--tree-descent)" strokeWidth={line} />
              case 'child-single':
                return <path key={e.key} d={onlyChildPath(e, geometry)} stroke="var(--tree-descent)" strokeWidth={line} fill="none" />
            }
          })}
          {streams && ribbons(streams).map(ribbon => (
            <g key={ribbon[0].ribbon} fill="none">
              {ribbon[0].over && ribbon.map(s => <path key={s.key} d={s.d} stroke="var(--color-page)" strokeWidth={CASING} />)}
              {ribbon.map(s => <path key={s.key} className="line-mark" d={s.d} stroke={lineColour(s.line)} strokeWidth={s.line === null ? 4 : STRAND} />)}
            </g>
          ))}
        </svg>

        {nodes.map(node => {
          const place = places?.get(node.id)
          const faceX = place ? place.x - (node.x - minX - NW / 2) : NW / 2
          const isCollapsed = collapsedIds.has(node.id)
          const visibleChildCount = (fullChildrenOf.get(node.id) ?? []).filter(cid => nodeMap.has(cid)).length
          const hasCollapsibleChildren = visibleChildCount > 0
          const hiddenCount = isCollapsed ? countSubtreeDescendants(node.id, fullChildrenOf) : 0

          return (
            <div key={node.id} data-node style={{
              position: 'absolute',
              left: node.x - minX - NW / 2,
              top:  node.y - minY - NH / 2,
              width: NW, height: NH,
            }} onClick={e => {
              if (isDragging.current) return
              if (e.shiftKey || e.ctrlKey || node.person.is_placeholder) {
                // Shift/Ctrl+click: set as focus without opening the detail panel.
                // A placeholder has no profile to open, so a plain click does the same.
                setProbandId(node.id)
              } else {
                onSelect(node.id)
              }
            }}>
              {place ? (
                <StationPerson person={node.person} selected={node.id === selectedId} isProband={node.id === effectiveProbandId} zoom={cardZoom} label={place.label} geometry={geometry} />
              ) : oval ? (
                <OvalPortrait person={node.person} selected={node.id === selectedId} isProband={node.id === effectiveProbandId} zoom={cardZoom} face={face} oval={oval} />
              ) : (
                <PortraitCard person={node.person} selected={node.id === selectedId} isProband={node.id === effectiveProbandId} zoom={cardZoom} face={face} width={NW} />
              )}

              {/* Collapse button: visible below nodes that have visible children, but not on direct ancestors */}
              {hasCollapsibleChildren && !isCollapsed && !directAncestorIds.has(node.id) && (
                <button
                  onClick={e => {
                    e.stopPropagation()
                    setCollapsedIds(prev => new Set([...prev, node.id]))
                  }}
                  className="absolute -translate-x-1/2 w-5 h-5 rounded-full bg-zinc-800 border border-zinc-600 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200 text-xs flex items-center justify-center transition-colors cursor-pointer"
                  style={{ top: NH + 4, left: faceX, zIndex: 20, scale: handle, transformOrigin: 'top' }}
                  title={t('treeView.collapse')}
                ><Icon name="chevron-down" className="w-3.5 h-3.5" /></button>
              )}

              {/* Expand button: visible on collapsed nodes */}
              {isCollapsed && (
                <button
                  onClick={e => {
                    e.stopPropagation()
                    setCollapsedIds(prev => { const s = new Set(prev); s.delete(node.id); return s })
                  }}
                  className="absolute -translate-x-1/2 h-5 min-w-[20px] px-1.5 flex items-center justify-center rounded-full font-bold text-xs bg-brand-800 border border-brand-500 text-brand-300 hover:bg-brand-700 transition-colors cursor-pointer select-none"
                  style={{ top: NH + 4, left: faceX, zIndex: 20, scale: handle, transformOrigin: 'top' }}
                  title={t('treeView.expand', { n: hiddenCount })}
                >+{hiddenCount}</button>
              )}

              {zoom < FAR && node.id === effectiveProbandId && (
                <span data-pin aria-hidden="true" className="absolute p-1.5 rounded-full bg-action text-on-action shadow-xl pointer-events-none"
                  style={{ left: faceX, bottom: NH, zIndex: 25, transform: `translateX(-50%) scale(${1 / zoom})`, transformOrigin: 'bottom' }}><Icon name="star" /></span>
              )}

              {/* Spouse cycling badge — shown when this person has 2+ explicit spouses */}
              {(() => {
                const allSpouses = fullSpousesOf.get(node.id) ?? []
                // In the whole tree everybody they were married to is there.
                if (allSpouses.length <= 1 || !people?.shownWith.has(node.id)) return null
                const activeId = people.shownWith.get(node.id)
                const activePerson = persons.find(p => p.id === activeId)
                const idx = activeId != null ? allSpouses.indexOf(activeId) : 0
                const firstName = activePerson
                  ? (activePerson.first_name?.trim() || displayPersonName(activePerson, nameOrder).split(' ')[0] || '?')
                  : '?'
                const goPrev = (e: React.MouseEvent) => {
                  e.stopPropagation()
                  setActiveSpouseOf(m => new Map([...m, [node.id, allSpouses[(idx - 1 + allSpouses.length) % allSpouses.length]]]))
                }
                const goNext = (e: React.MouseEvent) => {
                  e.stopPropagation()
                  setActiveSpouseOf(m => new Map([...m, [node.id, allSpouses[(idx + 1) % allSpouses.length]]]))
                }
                return (
                  <div
                    data-node
                    style={{ position: 'absolute', top: -26, left: place ? NW - faceX : '50%', transform: `translateX(-50%) scale(${handle})`, transformOrigin: 'bottom', zIndex: 20 }}
                    className="flex items-center h-6 rounded-full whitespace-nowrap select-none tree-spouses bg-popover border border-edge text-ink"
                  >
                    <button onClick={goPrev} title={t('treeView.prevSpouse')}
                      className="px-1.5 h-full flex items-center text-xs hover:text-ink-strong transition-colors cursor-pointer rounded-l-full hover:bg-violet-900/50"><Icon name="chevron-left" className="w-3.5 h-3.5" /></button>
                    <span className="text-xs font-medium px-0.5">{firstName}</span>
                    <span className="text-xs pr-0.5 text-soft">{idx + 1}/{allSpouses.length}</span>
                    <button onClick={goNext} title={t('treeView.nextSpouse')}
                      className="px-1.5 h-full flex items-center text-xs hover:text-ink-strong transition-colors cursor-pointer rounded-r-full hover:bg-violet-900/50"><Icon name="chevron-right" className="w-3.5 h-3.5" /></button>
                  </div>
                )
              })()}
            </div>
          )
        })}
      </div>

      {/* The tree must not take what is done in the window for a click or a drag on itself. */}
      {picture && (
        <div className="contents" onMouseDown={e => e.stopPropagation()} onMouseUp={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}><TreeExportModal
          nodes={picture.nodes}
          edges={picture.edges}
          {...picture.bounds}
          probandId={effectiveProbandId}
          places={picture.places}
          streams={picture.streams}
          leftOut={picture.leftOut}
          onClose={() => setExportOpen(false)}
        /></div>
      )}
    </div>
  )
}
