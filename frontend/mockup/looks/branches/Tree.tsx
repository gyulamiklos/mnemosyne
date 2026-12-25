import { useEffect, useMemo, useRef } from 'react'
import { LINE_LETTERS } from '../../../src/familyLines'
import { lineColour, LineLetters, useLines } from '../../../src/lineMarks'
import { ribbons } from '../../../src/lineStrands'
import { Button, Icon, IconButton } from '../../../src/ui'
import { useDraft, useFamily, useNameOf, useSession } from '../../model/store'
import { useFrame, useWide } from '../../../src/hub/frame'
import { shortName, yearsOf } from '../../parts/people'
import { RingPortrait } from '../../parts/pictures'
import { Sheet } from '../../../src/hub/Sheet'
import { href, navigate, useOverlay, useRoute } from '../../../src/hub/route'
import { useText } from '../../texts'
import type { Camera } from '../../../src/hub/tree/camera'
import type { CardSize, TreeLayout } from '../../../src/hub/tree/layout'
import { streams, type Place } from '../../tree/streams'
import { TreeStage, useTree } from '../../tree/TreeStage'
import { fadedColour, LineKey, useOwnLines, useView } from './lines'
import { PersonColumn, PersonPeek } from './Person'

/** `face` is the size of a portrait, which begins `top` px under the edge of its card; `strand` is the width of a line and `pitch` the way to the next one. */
type Stations = CardSize & { face: number; top: number; strand: number; pitch: number }
/** Four grandparents side by side are as wide as a phone. */
const PHONE = { width: 80, height: 121, coupleGap: 14, gap: 16, rowGap: 44, families: 20, face: 62, top: 7, strand: 6, pitch: 7 } satisfies Stations
const DESK = { width: 136, height: 146, coupleGap: 40, gap: 30, rowGap: 46, families: 56, face: 74, top: 7, strand: 8, pitch: 10 } satisfies Stations
/** How much of the sheet is seen on a phone when somebody is chosen. */
const PEEK = 268, KEY = 61, TOOLS = 60, SIDE = 372

/** The four lines. A marriage is a thin grey one, so that the wide ones say descent and nothing else. */
function Streams({ layout, size }: { layout: TreeLayout; size: Stations }) {
  const { of } = useLines()!, { line } = useView()
  const places = useMemo(() => new Map<number, Place>(layout.nodes.map(n => [n.id, { x: n.x, y: n.y - size.height / 2 + size.top + size.face / 2 }])), [layout, size])
  const all = useMemo(() => ribbons(streams(layout, places, of, { radius: size.face / 2, pitch: size.pitch })), [layout, places, of, size])
  return (
    <g fill="none">
      {layout.couples.map(c => {
        const a = places.get(c.a)!, b = places.get(c.b)!
        return <path key={`${c.a}-${c.b}`} d={`M${a.x} ${a.y}${c.under ? `V${c.y}` : ''}H${b.x}V${b.y}`} stroke="var(--tree-marriage)" strokeWidth={2} />
      })}
      {all.map(ribbon => (
        <g key={ribbon[0].ribbon}>
          {ribbon[0].over && ribbon.map(s => <path key={s.key} d={s.d} stroke="var(--color-page)" strokeWidth={size.strand + 6} />)}
          {ribbon.map(s => <path key={s.key} data-strand={s.line === null ? '-' : LINE_LETTERS[s.line]} d={s.d} stroke={line === null || line === s.line ? lineColour(s.line) : fadedColour(s.line)} strokeWidth={s.line === null ? 3 : size.strand} />)}
        </g>
      ))}
    </g>
  )
}

export function TreeScreen() {
  const t = useText(), nameOf = useNameOf()
  const wide = useWide(), { width, height } = useFrame()
  const index = useFamily(), { touches } = useDraft()
  const { me } = useSession(), { id } = useRoute()
  const root = index.person.has(Number(id)) ? Number(id) : me ?? index.family.start
  const sheet = useOverlay('sheet'), search = useOverlay('search')
  const chosen = sheet.value ? index.person.get(Number(sheet.value)) : undefined
  const lines = useOwnLines(), { who, setWho, inTree } = useView()
  const size: Stations = wide ? DESK : PHONE
  const tree = useTree(root, size), { layout } = tree
  const camera = useRef<Camera>(null)
  const peek = Math.min(PEEK, height * 0.45)
  inTree.current = useMemo(() => new Set(layout.nodes.map(n => n.id)), [layout])

  // On a computer the chosen person goes along from tab to tab, and into the tree as well.
  const first = useRef(true), chosenId = chosen?.id ?? null
  useEffect(() => {
    if (!wide) return
    if (first.current && who !== null && chosenId === null) navigate(`${href('tree', inTree.current.has(who) ? id : who)}?sheet=${who}`, { replace: true })
    else setWho(chosenId)
    first.current = false
  }, [chosenId]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleWhole = () => {
    tree.setWhole(!tree.whole)
    // After the cards have been placed. On a phone the whole tree would be too small to know anybody; "Fit" still shows it.
    requestAnimationFrame(() => requestAnimationFrame(() => tree.whole ? camera.current?.home() : wide ? camera.current?.fit() : camera.current?.centre(0, 0, 0.5)))
  }
  const name = (n: number) => nameOf(index.person.get(n))
  const title = t('tree.of', { name: name(root) })
  const stage = (
    <TreeStage tree={tree} camera={camera} label={title} help={t('tree.help')} selected={chosenId} onSelect={p => sheet.open(p)}
      inset={!chosen ? { top: wide ? 8 : 34, bottom: TOOLS } : wide ? { top: 8, right: SIDE } : { top: 34, bottom: peek - KEY }}
      nameOf={n => [name(n), yearsOf(index.person.get(n)!)].filter(Boolean).join(', ')}
      handleLabel={(h, n) => t(`tree.${h.branch}.${h.open ? 'close' : 'open'}`, { name: name(n.id), n: h.count })}
      renderLines={l => <Streams layout={l} size={size} />}
      renderHandle={h => <span className="stop-more" data-open={h.open || undefined}>{h.open ? <Icon name="minus" className="size-3" /> : `+${h.count}`}</span>}
      renderCard={(n, { selected }) => {
        const p = index.person.get(n.id)!, own = lines.person(p)
        return (
          <span className="station" data-root={n.role === 'root' || undefined} data-chosen={selected || undefined} data-off={!lines.picked(own) || undefined} style={{ paddingTop: size.top }}>
            <span className="station-round"><RingPortrait person={p} size={size.face} room={1.45} /></span>
            <span className="station-text">
              <span className="station-name">{wide ? nameOf(p) : shortName(p)}</span>
              <span className="station-years">{yearsOf(p)}{wide && <LineLetters lines={own} className="ml-1.5" />}{touches('person', p.id) && <Icon name="edit" className="ml-1 inline size-3.5 align-[-2px] text-ink" />}</span>
            </span>
          </span>
        )
      }} />
  )
  const tools = (
    <div className="tree-tools absolute inset-x-3 bottom-2 flex justify-center wide:inset-x-5 wide:bottom-4 wide:justify-end" style={wide && chosen ? { right: SIDE + 20 } : undefined}>
      <div className="flex max-w-full items-center rounded-xl border border-line bg-sheet p-1 text-ink shadow-xl">
        <Button size="md" variant="quiet" onClick={toggleWhole}>{t(tree.whole ? 'tree.near' : 'tree.whole')}</Button>
        {root !== me && <Button size="md" variant="quiet" onClick={() => navigate(href('tree'))}>{t('tree.me')}</Button>}
        <span aria-hidden="true" className="mx-1 h-6 w-px bg-line" />
        {wide
          ? <><IconButton size="md" icon="minus" label={t('tree.out')} onClick={() => camera.current?.zoomBy(1 / 1.4)} /><IconButton size="md" icon="plus" label={t('tree.in')} onClick={() => camera.current?.zoomBy(1.4)} /></>
          : <IconButton size="md" icon="search" label={t('search')} onClick={() => search.open()} />}
        <IconButton size="md" icon="scan" label={t('tree.fit')} onClick={() => camera.current?.fit()} />
        <IconButton size="md" icon="target" label={t('tree.center')} onClick={() => camera.current?.home()} />
      </div>
    </div>
  )
  if (wide) return (
    <>
      <div className="absolute inset-0 flex flex-col">
        <div className="flex h-14 shrink-0 items-center gap-4 pl-5 pr-3" style={chosen ? { paddingRight: SIDE + 12 } : undefined}><h1 className={chosen && width < 1200 ? 'sr-only' : 'min-w-0 flex-1 text-[1.1rem] font-semibold leading-tight line-clamp-2'}>{title}</h1><LineKey /></div>
        <div className="relative min-h-0 flex-1">{stage}{tools}</div>
      </div>
      {chosen && <Sheet title={nameOf(chosen)} hideTitle wide="side" peek={peek} onClose={sheet.close}><PersonColumn key={chosenId} person={chosen} inTree /></Sheet>}
    </>
  )
  return (
    <>
      <div className="absolute inset-0 flex flex-col pt-(--safe-top)">
        <div className="relative min-h-0 flex-1">
          {stage}
          <h1 className="pointer-events-none absolute left-2 top-1.5 max-w-[calc(100%-1rem)] truncate rounded-md bg-page/90 px-2 py-0.5 font-semibold">{title}</h1>
          {tools}
        </div>
        <LineKey className="shrink-0 border-t border-line bg-sheet px-(--edge)" />
      </div>
      {chosen && <Sheet title={nameOf(chosen)} hideTitle peek={peek} wide="side" onClose={sheet.close}><PersonPeek key={chosenId} person={chosen} /></Sheet>}
    </>
  )
}
