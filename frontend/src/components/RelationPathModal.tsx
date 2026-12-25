import { useRef, useState } from 'react'
import { api } from '../api'
import type { PersonFull, Relation } from '../types'
import { useSettings, displayPersonName, displayInitials, useT } from '../SettingsContext'
import type { NameOrder } from '../SettingsContext'
import { useBackdropClose } from '../modalBackdrop'
import { useEscape } from '../ui/overlay'
import { token } from '../look'
import { drawKinship, layoutKinship, type EdgeLabel, type KinshipSizes, type PathEdge } from '../kinshipLayout'

type Token = Parameters<typeof token>[0]
type TFn = (key: string, vars?: Record<string, string | number>) => string

// ── BFS path finder ────────────────────────────────────────────────────────────

function findPath(fromId: number, toId: number, relations: Relation[]): PathEdge[] | null {
  if (fromId === toId) return []

  type Adj = { toId: number; label: EdgeLabel; blood: boolean }
  const adj = new Map<number, Adj[]>()
  const push = (from: number, e: Adj) => {
    if (!adj.has(from)) adj.set(from, [])
    adj.get(from)!.push(e)
  }

  for (const r of relations) {
    if (r.type === 'parent') {
      push(r.person_a_id, { toId: r.person_b_id, label: 'parent', blood: true })
      push(r.person_b_id, { toId: r.person_a_id, label: 'child',  blood: true })
    } else if (r.type === 'sibling') {
      push(r.person_a_id, { toId: r.person_b_id, label: 'sibling', blood: true })
      push(r.person_b_id, { toId: r.person_a_id, label: 'sibling', blood: true })
    } else if (r.type === 'spouse') {
      push(r.person_a_id, { toId: r.person_b_id, label: 'spouse', blood: false })
      push(r.person_b_id, { toId: r.person_a_id, label: 'spouse', blood: false })
    }
  }

  const prev = new Map<number, { from: number; edge: Adj } | null>([[fromId, null]])
  const queue = [fromId]

  while (queue.length) {
    const cur = queue.shift()!
    if (cur === toId) {
      const path: PathEdge[] = []
      let id = toId
      while (id !== fromId) {
        const entry = prev.get(id)!
        path.unshift({ fromId: entry.from, toId: id, label: entry.edge.label, blood: entry.edge.blood })
        id = entry.from
      }
      return path
    }
    for (const e of adj.get(cur) ?? []) {
      if (!prev.has(e.toId)) {
        prev.set(e.toId, { from: cur, edge: e })
        queue.push(e.toId)
      }
    }
  }
  return null
}

// ── LCA computation ────────────────────────────────────────────────────────────

// BFS upward through parent relations, returns every ancestor with their depth
function ancestorsWithDepth(personId: number, relations: Relation[]): Map<number, number> {
  const result = new Map<number, number>([[personId, 0]])
  const queue: [number, number][] = [[personId, 0]]
  while (queue.length) {
    const [cur, d] = queue.shift()!
    for (const r of relations) {
      if (r.type === 'parent' && r.person_b_id === cur && !result.has(r.person_a_id)) {
        result.set(r.person_a_id, d + 1)
        queue.push([r.person_a_id, d + 1])
      }
    }
  }
  return result
}

// Returns the nearest common ancestor, preferring male when equidistant
function findLCA(
  personAId: number,
  personBId: number,
  relations: Relation[],
  byId: Map<number, PersonFull>,
): number | null {
  const dA = ancestorsWithDepth(personAId, relations)
  const dB = ancestorsWithDepth(personBId, relations)

  const candidates: Array<{ id: number; total: number }> = []
  for (const [id, depthA] of dA) {
    if (dB.has(id)) candidates.push({ id, total: depthA + dB.get(id)! })
  }
  if (!candidates.length) return null

  const minDepth = Math.min(...candidates.map(c => c.total))
  const best = candidates.filter(c => c.total === minDepth)
  const male = best.find(c => byId.get(c.id)?.sex === 'M')
  return (male ?? best[0]).id
}

// ── Sizes (the places come from kinshipLayout.ts) ─────────────────────────────

/** 48 px face, three lines of name, one line of years. */
const SCREEN: KinshipSizes = { cardW: 140, cardH: 142, gapX: 84, gapY: 44, lineY: 34 }
/** Three lines are kept free only where somebody has a name that needs them. */
const fitted = (sizes: KinshipSizes, names: string[]): KinshipSizes =>
  names.some(name => name.length > 28) ? sizes : { ...sizes, cardH: sizes.cardH - 16 }
/** The badge of the common ancestor sits on the edge of its card. */
const BADGE = 12

const LABEL_KEY: Record<EdgeLabel, string> = {
  parent:  'relPath.parentOf',
  child:   'relPath.childOf',
  sibling: 'relPath.sibling',
  spouse:  'relPath.spouse',
}

const labelText = (label: EdgeLabel, t: TFn) => t(LABEL_KEY[label])

// Line colour per relation kind. Spouse edges get their own hue so a marriage
// link never reads as a descent link.
function edgeStroke(label: EdgeLabel, highlight?: boolean) {
  if (label === 'spouse') return highlight ? 'var(--path-marriage-active)' : 'var(--path-marriage)'
  return 'var(--path-line)'
}

function labelPillClass(blood: boolean, highlight?: boolean) {
  return [
    'px-1.5 py-px rounded text-[11px] leading-4 font-medium whitespace-nowrap',
    blood
      ? 'text-zinc-500 bg-zinc-800/80'
      : highlight
      ? 'text-blue-300 bg-blue-950/60 border border-blue-700/50'
      : 'text-violet-400 bg-violet-950/60 border border-violet-800/40',
  ].join(' ')
}

// ── Person mini-card ───────────────────────────────────────────────────────────

type HighlightType = 'endpoint' | 'lca' | 'marriage'

function MiniCard({ person, highlightType, onClick }: {
  person: PersonFull
  highlightType?: HighlightType
  onClick?: () => void
}) {
  const [err, setErr] = useState(false)
  const { nameOrder } = useSettings()
  const t = useT()
  const initials = displayInitials(person)
  const by = person.birth_date ? person.birth_date.slice(0, 4) : person.birth_year != null ? String(person.birth_year) : null
  const dy = person.death_date ? person.death_date.slice(0, 4) : person.death_year != null ? String(person.death_year) : null
  const years = [by, dy].filter(Boolean).join('–')

  const ringClass =
    highlightType === 'lca'      ? 'ring-2 ring-rose-500 bg-zinc-700' :
    highlightType === 'marriage' ? 'ring-2 ring-blue-400/80 bg-zinc-700' :
    highlightType === 'endpoint' ? 'ring-2 ring-violet-500/60 bg-zinc-700' :
    'bg-zinc-800 border border-zinc-700'

  const clickable = !!onClick
  const hoverRing = clickable
    ? highlightType === 'lca'      ? 'hover:ring-rose-400'
    : highlightType === 'marriage' ? 'hover:ring-blue-300/90'
    : highlightType === 'endpoint' ? 'hover:ring-violet-400'
    : 'hover:ring-2 hover:ring-zinc-500'
    : ''

  return (
    <div className="kin-card relative w-full h-full flex flex-col items-center gap-1.5 pt-2.5 px-1.5 rounded-lg bg-zinc-800/60">
      {highlightType === 'lca' && (
        <p className="absolute -top-3 px-1.5 rounded bg-rose-950 border border-rose-900 text-rose-300 text-[11px] leading-4 font-medium whitespace-nowrap">{t('relPath.lcaBadge')}</p>
      )}
      <button
        onClick={onClick}
        disabled={!clickable}
        title={clickable ? t('relPath.openPerson', { name: displayPersonName(person, nameOrder) })
          : person.is_placeholder ? t('person.privatePerson') : undefined}
        className={`w-12 h-12 shrink-0 rounded-full overflow-hidden flex items-center justify-center transition-all ${ringClass} ${hoverRing} ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
      >
        {person.thumbnail_face_id && !err
          ? <img src={api.faceThumbnailUrl(person.thumbnail_face_id, 96)} alt="" className="w-full h-full object-cover" onError={() => setErr(true)} />
          : <span className="text-sm font-semibold text-zinc-400">{initials}</span>
        }
      </button>
      <div className="text-center w-full">
        <button
          onClick={onClick}
          disabled={!clickable}
          title={displayPersonName(person, nameOrder)}
          className={`text-[13px] font-semibold leading-4 line-clamp-3 break-words w-full transition-colors ${highlightType === 'lca' ? 'text-rose-300' : 'text-zinc-100'} ${clickable ? 'hover:underline cursor-pointer' : 'cursor-default'}`}
        >
          {displayPersonName(person, nameOrder)}
        </button>
        {years && <p className="text-xs leading-4 text-zinc-400 tabular-nums">{years}</p>}
      </div>
    </div>
  )
}

// ── The path as a small tree ──────────────────────────────────────────────────

function KinshipTree({ start, path, byId, highlightMap, onOpen }: {
  start: PersonFull
  path: PathEdge[]
  byId: Map<number, PersonFull>
  highlightMap: Map<number, HighlightType>
  onOpen?: (id: number) => void
}) {
  const t = useT()
  const { nameOrder } = useSettings()
  const people = [start, ...path.flatMap(e => byId.get(e.toId) ?? [])]
  const sizes = fitted(SCREEN, people.map(p => displayPersonName(p, nameOrder)))
  const { width, height, cards, links } = drawKinship(layoutKinship(start.id, path), path, sizes)
  // A long path is made a little smaller, as far as the names stay readable; then it scrolls.
  const scale = Math.min(1, Math.max(0.85, Math.min((window.innerWidth * 0.92 - 48) / width, (window.innerHeight * 0.92 - 190) / height)))

  return (
    <div className="mx-auto" style={{ width: width * scale, height: (height + BADGE) * scale }}>
      <div className="relative" style={{ width, height, top: BADGE * scale, transform: `scale(${scale})`, transformOrigin: 'left top' }}>
        <svg className="absolute inset-0 pointer-events-none" width={width} height={height} aria-hidden="true">
          {links.map(({ edge, points }, i) => {
            const stroke = edgeStroke(edge.label, !edge.blood)
            // Marriage bar: a double rule, the genealogical convention for a union
            if (edge.label === 'spouse') return [-2, 2].map(dy => (
              <line key={`${i}${dy}`} x1={points[0][0]} y1={points[0][1] + dy} x2={points[1][0]} y2={points[1][1] + dy} stroke={stroke} strokeWidth={1.5} />
            ))
            return <polyline key={i} points={points.join(' ')} fill="none" stroke={stroke} strokeWidth={1.5} />
          })}
        </svg>
        {links.map(({ edge, points: [[x1, y], [x2]] }, i) => (edge.label === 'spouse' || edge.label === 'sibling') && (
          <span key={i} aria-hidden="true" className={`absolute -translate-x-1/2 ${labelPillClass(edge.blood, !edge.blood)}`} style={{ left: (x1 + x2) / 2, top: y + 8 }}>
            {labelText(edge.label, t)}
          </span>
        ))}
        {cards.map(({ id, x, y }, i) => {
          const person = byId.get(id)
          return person && (
            <div key={id} data-kin={id} className="absolute" style={{ left: x, top: y, width: sizes.cardW, height: sizes.cardH }}>
              {i > 0 && <span className="sr-only">{labelText(path[i - 1].label, t)}</span>}
              <MiniCard person={person} highlightType={highlightMap.get(id)} onClick={onOpen && !person.is_placeholder ? () => onOpen(id) : undefined} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Canvas export ─────────────────────────────────────────────────────────────

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.arcTo(x + w, y, x + w, y + r, r)
  ctx.lineTo(x + w, y + h - r)
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r)
  ctx.lineTo(x + r, y + h)
  ctx.arcTo(x, y + h, x, y + h - r, r)
  ctx.lineTo(x, y + r)
  ctx.arcTo(x, y, x + r, y, r)
  ctx.closePath()
}

async function exportRelationPathPNG(
  chainPersons: PersonFull[],
  path: PathEdge[],
  highlightMap: Map<number, HighlightType>,
  personA: PersonFull,
  personB: PersonFull,
  nameOrder: NameOrder,
  lcaId: number | null,
  byId: Map<number, PersonFull>,
  isBloodOnly: boolean,
  steps: number,
  t: TFn,
) {
  const DPR = 2
  const SIZES = fitted({ cardW: 144, cardH: 138, gapX: 80, gapY: 44, lineY: 34 }, chainPersons.map(p => displayPersonName(p, nameOrder)))
  const AVATAR_R = 24
  const CPAD     = 48
  const HEADER_H = 80
  const FOOTER_H = steps > 0 ? 54 : 0

  const tree    = drawKinship(layoutKinship(personA.id, path), path, SIZES)
  // The title and the line at the foot need some width, also over a single column.
  const canvasW = Math.max(tree.width, 420) + CPAD * 2
  const canvasH = CPAD + HEADER_H + tree.height + FOOTER_H + CPAD
  const startX  = (canvasW - tree.width) / 2

  // Pre-load avatar images
  const avatarImgs = new Map<number, HTMLImageElement | null>()
  await Promise.all(
    chainPersons
      .filter(p => p.thumbnail_face_id != null)
      .map(p => new Promise<void>(res => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.onload  = () => { avatarImgs.set(p.id, img);  res() }
        img.onerror = () => { avatarImgs.set(p.id, null); res() }
        img.src = api.faceThumbnailUrl(p.thumbnail_face_id!, 80)
      }))
  )

  const canvas = document.createElement('canvas')
  canvas.width  = canvasW * DPR
  canvas.height = canvasH * DPR
  const ctx = canvas.getContext('2d')!
  ctx.scale(DPR, DPR)

  const font = token('--picture-font')

  // Background
  ctx.fillStyle = token('--picture-page')
  ctx.fillRect(0, 0, canvasW, canvasH)

  // Header
  const nameA = displayPersonName(personA, nameOrder) || t('relPath.unnamed')
  const nameB = displayPersonName(personB, nameOrder) || t('relPath.unnamed')
  ctx.textAlign    = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = token('--picture-faint')
  ctx.font = `600 10px ${font}`
  ctx.fillText(t('relPath.heading').toUpperCase(), canvasW / 2, CPAD + 14)
  ctx.fillStyle = token('--picture-title')
  ctx.font = `700 15px ${font}`
  ctx.fillText(`${nameA}  ·  ${nameB}`, canvasW / 2, CPAD + 38)
  ctx.fillStyle = token('--picture-rule')
  ctx.fillRect(CPAD, CPAD + 50, canvasW - CPAD * 2, 1)

  const startY = CPAD + HEADER_H

  // ── helpers ──────────────────────────────────────────────────────────────

  function drawAvatar(person: PersonFull, cx: number, cy: number) {
    const ht        = highlightMap.get(person.id)
    const ringColor = ht === 'lca' ? token('--picture-ancestor') : ht === 'endpoint' ? token('--picture-endpoint') : ht === 'marriage' ? token('--picture-marriage') : null

    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, AVATAR_R, 0, Math.PI * 2)
    ctx.clip()
    const img = avatarImgs.get(person.id)
    if (img) {
      ctx.drawImage(img, cx - AVATAR_R, cy - AVATAR_R, AVATAR_R * 2, AVATAR_R * 2)
    } else {
      ctx.fillStyle = token('--picture-avatar')
      ctx.fillRect(cx - AVATAR_R, cy - AVATAR_R, AVATAR_R * 2, AVATAR_R * 2)
    }
    ctx.restore()

    if (!img) {
      ctx.fillStyle    = token('--picture-initials')
      ctx.font         = `700 ${Math.floor(AVATAR_R * 0.55)}px ${font}`
      ctx.textAlign    = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(displayInitials(person), cx, cy)
      ctx.textBaseline = 'alphabetic'
    }

    if (ringColor) {
      ctx.beginPath()
      ctx.arc(cx, cy, AVATAR_R + 2.5, 0, Math.PI * 2)
      ctx.strokeStyle = ringColor
      ctx.lineWidth   = 2.5
      ctx.stroke()
    } else {
      ctx.beginPath()
      ctx.arc(cx, cy, AVATAR_R, 0, Math.PI * 2)
      ctx.strokeStyle = token('--picture-avatar')
      ctx.lineWidth   = 1
      ctx.stroke()
    }

    ctx.textAlign    = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.font         = `600 12px ${font}`
    ctx.fillStyle = token(ht === 'lca' ? '--picture-ancestor-name' : '--picture-name')
    const lines = wrapped(displayPersonName(person, nameOrder) || t('relPath.unnamed'), SIZES.cardW - 12, 3)
    lines.forEach((line, i) => ctx.fillText(line, cx, cy + AVATAR_R + 18 + i * 15))

    if (ht === 'lca') drawTag(t('relPath.lcaBadge'), cx, cy - SIZES.lineY - 4, '--picture-tag', '--picture-ancestor-badge', '--picture-ancestor-name')

    const by = person.birth_date ? person.birth_date.slice(0, 4) : person.birth_year != null ? String(person.birth_year) : null
    const dy = person.death_date ? person.death_date.slice(0, 4) : person.death_year != null ? String(person.death_year) : null
    const years = [by, dy].filter(Boolean).join('–')
    if (years) {
      ctx.fillStyle = token('--picture-years')
      ctx.font      = `400 11px ${font}`
      ctx.fillText(years, cx, cy + AVATAR_R + 18 + lines.length * 15)
    }
  }

  /** Breaks a name between words; what does not fit into `most` lines ends in an ellipsis. */
  function wrapped(text: string, width: number, most: number): string[] {
    const fits = (s: string) => ctx.measureText(s).width <= width
    const lines: string[] = []
    for (const word of text.split(' ')) {
      const last = lines[lines.length - 1]
      if (last !== undefined && fits(`${last} ${word}`)) lines[lines.length - 1] = `${last} ${word}`
      else lines.push(word)
    }
    const kept = lines.slice(0, most)
    if (lines.length > most) kept[most - 1] += '…'
    return kept.map(line => {
      if (fits(line)) return line
      let short = line.replace(/…$/, '')
      while (short.length > 1 && !fits(`${short}…`)) short = short.slice(0, -1)
      return `${short}…`
    })
  }

  function drawTag(label: string, x: number, y: number, back: Token, edge: Token, ink: Token) {
    ctx.font = `600 10px ${font}`
    const w = ctx.measureText(label).width + 12, h = 16
    roundRect(ctx, x - w / 2, y - h / 2, w, h, 3)
    ctx.fillStyle = token(back)
    ctx.fill()
    ctx.strokeStyle = token(edge)
    ctx.lineWidth   = 0.5
    ctx.stroke()
    ctx.fillStyle    = token(ink)
    ctx.textAlign    = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, x, y + 0.5)
    ctx.textBaseline = 'alphabetic'
  }

  // ── The tree ──────────────────────────────────────────────────────────────

  ctx.save()
  ctx.translate(startX, startY)
  for (const { edge, points } of tree.links) {
    ctx.strokeStyle = token(edge.label === 'spouse' ? '--path-marriage' : '--path-line')
    ctx.lineWidth   = 1.5
    // Marriage bar: double rule, as on the screen
    for (const dy of edge.label === 'spouse' ? [-2, 2] : [0]) {
      ctx.beginPath()
      points.forEach(([x, y], i) => i ? ctx.lineTo(x, y + dy) : ctx.moveTo(x, y + dy))
      ctx.stroke()
    }
    if (edge.label === 'spouse' || edge.label === 'sibling') {
      const of = edge.blood ? '--picture-tag' : '--picture-tag-marriage'
      drawTag(labelText(edge.label, t), (points[0][0] + points[1][0]) / 2, points[0][1] + 16, of, `${of}-line`, `${of}-text`)
    }
  }
  tree.cards.forEach(({ id, x, y }) => {
    const person = byId.get(id)
    if (!person) return
    roundRect(ctx, x, y, SIZES.cardW, SIZES.cardH, 8)
    ctx.fillStyle = token('--picture-tag')
    ctx.fill()
    drawAvatar(person, x + SIZES.cardW / 2, y + SIZES.lineY)
  })
  ctx.restore()

  // ── Footer ────────────────────────────────────────────────────────────────

  if (steps > 0) {
    const fy = startY + tree.height + 28
    ctx.fillStyle = token('--picture-rule')
    ctx.fillRect(CPAD, fy - 10, canvasW - CPAD * 2, 1)

    ctx.textBaseline = 'middle'
    ctx.textAlign    = 'left'
    ctx.font         = `600 11px ${font}`
    ctx.fillStyle    = token(isBloodOnly ? '--picture-blood' : '--picture-by-marriage')
    ctx.fillText(`♥ ${isBloodOnly ? t('relPath.blood') : t('relPath.marriage')}`, CPAD, fy + 10)

    ctx.textAlign = 'right'
    ctx.fillStyle = token('--picture-faint')
    ctx.font      = `400 11px ${font}`
    ctx.fillText(steps === 1 ? t('relPath.stepOne') : t('relPath.stepMany', { n: steps }), canvasW - CPAD, fy + 10)

    if (lcaId) {
      const lcaP = byId.get(lcaId)
      if (lcaP) {
        ctx.textAlign = 'left'
        ctx.fillStyle = token('--picture-ancestor-name')
        ctx.font      = `400 9px ${font}`
        ctx.fillText(`${t('relPath.lcaLabel')} ${displayPersonName(lcaP, nameOrder)}`, CPAD, fy + 28)
      }
    }
    ctx.textBaseline = 'alphabetic'
  }

  // Watermark
  ctx.fillStyle    = token('--picture-watermark')
  ctx.font         = `400 8px ${font}`
  ctx.textAlign    = 'right'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('Mnemosyne', canvasW - CPAD / 2, canvasH - 10)

  // Download
  const safeName = `${nameA}_${nameB}`.replace(/[^a-zA-Z0-9_-]/g, '_')
  canvas.toBlob(blob => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const a   = document.createElement('a')
    a.download = `relationship_${safeName}.png`
    a.href = url
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }, 'image/png')
}

// ── Main modal ─────────────────────────────────────────────────────────────────

interface Props {
  personA: PersonFull
  personB: PersonFull
  persons: PersonFull[]
  relations: Relation[]
  onClose: () => void
  onNavigate?: (personId: number) => void
}

export default function RelationPathModal({ personA, personB, persons, relations, onClose, onNavigate }: Props) {
  const { nameOrder } = useSettings()
  const t = useT()
  const backdrop = useBackdropClose(onClose)
  const panel = useRef<HTMLDivElement>(null)
  useEscape(panel, onClose)
  const [exporting, setExporting] = useState(false)
  const byId = new Map(persons.map(p => [p.id, p]))

  const path = findPath(personA.id, personB.id, relations)
  const hasPath = path !== null
  const isBloodOnly = path !== null && path.every(e => e.blood)
  const steps = path?.length ?? 0

  // Build display chain
  const chainPersons: PersonFull[] = [personA]
  if (path && path.length > 0) {
    for (const edge of path) {
      const p = byId.get(edge.toId)
      if (p) chainPersons.push(p)
    }
  }

  // ── LCA + highlight computation ────────────────────────────────────────────
  const lcaId = isBloodOnly ? findLCA(personA.id, personB.id, relations, byId) : null
  const lcaInChain = lcaId != null && chainPersons.some(p => p.id === lcaId)

  const highlightMap = new Map<number, HighlightType>()
  highlightMap.set(personA.id, 'endpoint')
  highlightMap.set(personB.id, 'endpoint')
  if (lcaId && lcaInChain) highlightMap.set(lcaId, 'lca')

  // Marriage bridge: mark persons adjacent to non-blood edges
  if (!isBloodOnly && path) {
    for (const edge of path) {
      if (!edge.blood) {
        if (!highlightMap.has(edge.fromId)) highlightMap.set(edge.fromId, 'marriage')
        if (!highlightMap.has(edge.toId))   highlightMap.set(edge.toId,   'marriage')
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-[500] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      {...backdrop}
    >
      <div ref={panel}
        className="flex flex-col max-w-[92vw] max-h-[92vh] bg-zinc-900 border border-zinc-700/80 rounded-2xl shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-5 pt-5 pb-4 border-b border-zinc-800">
          <div>
            <p className="text-xs text-zinc-500 uppercase tracking-widest font-semibold mb-1">{t('relPath.heading')}</p>
            <h2 className="text-sm font-semibold text-zinc-100">
              {displayPersonName(personA, nameOrder)}
              <span className="text-zinc-500 font-normal mx-2">{t('relPath.and')}</span>
              {displayPersonName(personB, nameOrder)}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 flex items-center justify-center text-zinc-400 hover:text-ink-strong transition-colors shrink-0 ml-4"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" d="M6 6l12 12M6 18L18 6" />
            </svg>
          </button>
        </div>

        {/* The path */}
        <div className="flex-1 min-h-0 overflow-auto px-6 py-5">
          {!hasPath && (
            <p className="text-sm text-zinc-500 text-center py-4 px-8">
              {t('relPath.none')}
            </p>
          )}

          {hasPath && chainPersons.length === 1 && (
            <p className="text-sm text-zinc-400 text-center py-2">{t('relPath.samePerson')}</p>
          )}

          {path && path.length > 0 && (
            <KinshipTree start={personA} path={path} byId={byId} highlightMap={highlightMap}
              onOpen={onNavigate && (id => { onClose(); onNavigate(id) })} />
          )}
        </div>

        {/* Footer */}
        {hasPath && (
          <div className="shrink-0 flex flex-wrap items-center gap-3 px-5 py-3 bg-zinc-950/50 border-t border-zinc-800">
            {steps > 0 && (
              <>
                <div className={[
                  'flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium',
                  isBloodOnly
                    ? 'bg-rose-950/60 text-rose-300 border border-rose-900/50'
                    : 'bg-blue-950/60 text-blue-300 border border-blue-900/50',
                ].join(' ')}>
                  {isBloodOnly ? (
                    <>
                      <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                        <path d="M10 3C7 7 4 10 4 13a6 6 0 0012 0c0-3-3-6-6-10z" />
                      </svg>
                      {t('relPath.blood')}
                    </>
                  ) : (
                    <>
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                      </svg>
                      {t('relPath.marriage')}
                    </>
                  )}
                </div>

                {lcaId && (
                  <div className="relative group/lca">
                    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-rose-950/60 text-rose-300 border border-rose-900/50 cursor-default select-none">
                      <svg className="w-3 h-3 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m8-9h1M3 12H2m15.07-6.07l.707.707M5.636 18.364l-.707.707M18.364 18.364l.707-.707M5.636 5.636l-.707-.707" />
                      </svg>
                      <span className="text-rose-500 mr-0.5">{t('relPath.lcaLabel')}</span>
                      {displayPersonName(byId.get(lcaId) ?? {}, nameOrder)}
                      {!lcaInChain && (
                        <span className="text-rose-600 ml-0.5">{t('relPath.notInPath')}</span>
                      )}
                    </div>
                    {/* Tooltip */}
                    <div className="pointer-events-none absolute bottom-full left-0 mb-2 w-64 opacity-0 group-hover/lca:opacity-100 transition-opacity duration-150 z-10">
                      <div className="bg-zinc-800 border border-zinc-700 rounded-xl shadow-2xl p-3">
                        <p className="text-xs font-semibold text-zinc-100 mb-1">{t('relPath.lcaTitle')}</p>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          {t('relPath.lcaDesc')}
                        </p>
                        {!lcaInChain && (
                          <p className="text-xs text-rose-400 mt-1.5 leading-relaxed">
                            {t('relPath.lcaNotShown')}
                          </p>
                        )}
                      </div>
                      <div className="w-2 h-2 bg-zinc-800 border-b border-r border-zinc-700 rotate-45 ml-4 -mt-1" />
                    </div>
                  </div>
                )}

                <span className="text-xs text-zinc-600">
                  {steps === 1 ? t('relPath.stepOne') : t('relPath.stepMany', { n: steps })}
                </span>
              </>
            )}

            <button
              onClick={async () => {
                setExporting(true)
                try {
                  await exportRelationPathPNG(chainPersons, path!, highlightMap, personA, personB, nameOrder, lcaId, byId, isBloodOnly, steps, t)
                } finally {
                  setExporting(false)
                }
              }}
              disabled={exporting}
              className="ml-auto flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200 border border-zinc-700/60 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {exporting ? (
                <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                </svg>
              ) : (
                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
              )}
              {exporting ? t('relPath.exporting') : t('relPath.exportPng')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
