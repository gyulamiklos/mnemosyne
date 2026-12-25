import { useRef, type CSSProperties } from 'react'
import { Button, Icon, IconButton } from '../../../src/ui'
import { useDraft, useFamily, useNameOf, useSession } from '../../model/store'
import { useFrame, useWide } from '../../../src/hub/frame'
import { shortName, yearsOf } from '../../parts/people'
import { Portrait } from '../../parts/pictures'
import { Sheet } from '../../../src/hub/Sheet'
import { href, navigate, useOverlay, useRoute } from '../../../src/hub/route'
import { useText } from '../../texts'
import type { Camera } from '../../../src/hub/tree/camera'
import { childPath, type CardSize, type TreeLayout } from '../../../src/hub/tree/layout'
import { TreeStage, useTree } from '../../tree/TreeStage'
import { PersonSheet } from './Person'

/** Four grandparents side by side are as wide as a phone. The medallion is at the top of its card. */
const PHONE = { width: 86, height: 138, coupleGap: 8, gap: 14, rowGap: 36, families: 18, oval: [64, 78] } satisfies CardSize & { oval: number[] }
const DESK = { width: 136, height: 172, coupleGap: 12, gap: 24, rowGap: 34, families: 56, oval: [80, 96] } satisfies CardSize & { oval: number[] }
/** How much of the sheet is seen on a phone when somebody is chosen. */
const PEEK = 264
const TOOLS = 68

/** Thin lines from medallion to medallion; a marriage is the genealogist's double line. */
function Lines({ layout, size }: { layout: TreeLayout; size: typeof PHONE }) {
  const [w, h] = size.oval, middle = 5 + h / 2 - size.height / 2, short = (size.width - w) / 2 - 5
  const married = new Set(layout.couples.filter(c => !c.under).map(c => [c.a, c.b].sort((a, b) => a - b).join('-')))
  return (
    <g fill="none" strokeWidth={1.5}>
      {layout.families.map(f => {
        const from = married.has([...f.parents].sort((a, b) => a - b).join('-')) ? { ...f, y: f.y + middle + 1.5 } : f
        return f.children.map(c => <path key={`${f.parents.join('-')}-${c.id}`} d={childPath(from, c, 'corner', 5)} stroke="var(--tree-descent)" />)
      })}
      {layout.couples.map(c => c.under
        ? [0, 3].map(d => <path key={`${c.a}-${c.b}-${d}`} d={`M${c.x1 + d} ${c.y - 9}V${c.y - d}H${c.x2 - d}V${c.y - 9}`} stroke="var(--tree-marriage)" />)
        : [-1.5, 1.5].map(d => <path key={`${c.a}-${c.b}-${d}`} d={`M${c.x1 - short} ${c.y + middle + d}H${c.x2 + short}`} stroke="var(--tree-marriage)" />))}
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
  const size = wide ? DESK : PHONE
  const tree = useTree(root, size)
  const camera = useRef<Camera>(null)
  const peek = Math.min(PEEK, height * 0.45)
  // Beside the tree two pages if there is room for them, or one that begins with the leaf.
  const spread = width >= 1240, side = spread ? 660 : 400
  const toggleWhole = () => {
    tree.setWhole(!tree.whole)
    // After the cards have been placed. On a phone the whole tree would be too small to know anybody; "Fit" still shows it.
    requestAnimationFrame(() => requestAnimationFrame(() => tree.whole ? camera.current?.home() : wide ? camera.current?.fit() : camera.current?.centre(0, 0, 0.5)))
  }
  const name = (n: number) => nameOf(index.person.get(n))
  const title = t('tree.of', { name: name(root) })
  return (
    <>
      <div className="absolute inset-x-0 bottom-0 top-(--safe-top) wide:top-0"><TreeStage tree={tree} camera={camera} label={title} help={t('tree.help')} selected={chosen?.id ?? null} onSelect={p => sheet.open(p)}
        inset={!chosen ? { top: wide ? 50 : 58, bottom: TOOLS } : wide ? { top: 44, right: side } : { top: 58, bottom: peek }}
        nameOf={n => [name(n), yearsOf(index.person.get(n)!)].filter(Boolean).join(', ')}
        handleLabel={(h, n) => t(`tree.${h.branch}.${h.open ? 'close' : 'open'}`, { name: name(n.id), n: h.count })}
        renderLines={layout => <Lines layout={layout} size={size} />}
        renderHandle={h => <span className="twig" data-open={h.open || undefined}>{h.open ? <Icon name="minus" className="size-3" /> : `+${h.count}`}</span>}
        renderCard={(n, { selected }) => {
          const p = index.person.get(n.id)!
          return (
            <span className="oval" data-root={n.role === 'root' || undefined} data-chosen={selected || undefined} style={{ '--oval-w': `${size.oval[0]}px`, '--oval-h': `${size.oval[1]}px` } as CSSProperties}>
              <Portrait person={p} room={1.4} className="oval-face font-title text-2xl" />
              <span className="oval-name">{wide ? nameOf(p) : shortName(p)}</span>
              <span className="oval-years">{yearsOf(p)}{touches('person', p.id) && <Icon name="edit" className="ml-1 inline size-3.5 align-[-2px] text-link" />}</span>
            </span>
          )
        }} /></div>
      <h1 className="pointer-events-none absolute left-[calc(var(--edge)-0.5rem)] top-[calc(0.5rem+var(--safe-top))] max-w-[calc(100%-2rem)] truncate bg-page/90 px-2 py-1 text-[1.25rem] font-medium wide:top-0 wide:text-[1.7rem]" style={wide && chosen ? { maxWidth: `calc(100% - ${side}px - 4rem)` } : undefined}>{title}</h1>
      <div className="tree-tools absolute inset-x-3 bottom-3 flex justify-center wide:inset-x-6 wide:bottom-5" style={wide && chosen ? { right: side + 24 } : undefined}>
        <div className="flex max-w-full items-center rounded-lg bg-sheet p-1 text-ink shadow-xl">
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
      {chosen && (
        <div className="contents" style={{ '--side-width': `${side}px` } as CSSProperties}>
          <Sheet title={nameOf(chosen)} hideTitle peek={peek} wide="side" onClose={sheet.close}>
            <PersonSheet key={chosen.id} person={chosen} spread={wide && spread} />
          </Sheet>
        </div>
      )}
    </>
  )
}
