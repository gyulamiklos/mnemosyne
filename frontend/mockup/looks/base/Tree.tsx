import { useRef } from 'react'
import { Button, Icon, IconButton } from '../../../src/ui'
import { useDraft, useFamily, useNameOf, useSession } from '../../model/store'
import { useFrame, useWide } from '../../../src/hub/frame'
import { shortName, yearsOf } from '../../parts/people'
import { Portrait } from '../../parts/pictures'
import { Sheet } from '../../../src/hub/Sheet'
import { href, navigate, useOverlay, useRoute } from '../../../src/hub/route'
import { useText } from '../../texts'
import type { Camera } from '../../../src/hub/tree/camera'
import type { CardSize } from '../../../src/hub/tree/layout'
import { TreeStage, useTree } from '../../tree/TreeStage'
import { Head } from '../../../src/hub/bits'
import { PersonSheet } from './Person'

/** Four grandparents side by side are as wide as a phone. Every couple stands over its child. */
const PHONE: CardSize = { width: 88, height: 128, coupleGap: 6, gap: 12, rowGap: 42, families: 14 }
const DESK: CardSize = { width: 132, height: 172, coupleGap: 14, gap: 26, rowGap: 48, families: 64 }
/** How much of the sheet is seen on a phone when somebody is chosen. */
const PEEK = 236
const TOOLS = 68

export function TreeScreen() {
  const t = useText(), nameOf = useNameOf()
  const wide = useWide(), { height } = useFrame()
  const index = useFamily(), { touches } = useDraft()
  const { me } = useSession(), { id } = useRoute()
  const root = index.person.has(Number(id)) ? Number(id) : me ?? index.family.start
  const sheet = useOverlay('sheet'), search = useOverlay('search')
  const chosen = sheet.value ? index.person.get(Number(sheet.value)) : undefined
  const tree = useTree(root, wide ? DESK : PHONE)
  const camera = useRef<Camera>(null)
  const peek = Math.min(PEEK, height * 0.45)
  const toggleWhole = () => {
    tree.setWhole(!tree.whole)
    // After the cards have been placed. On a phone the whole tree would be too small to know anybody; "Fit" still shows it.
    requestAnimationFrame(() => requestAnimationFrame(() => tree.whole ? camera.current?.home() : wide ? camera.current?.fit() : camera.current?.centre(0, 0, 0.5)))
  }
  const name = (n: number) => nameOf(index.person.get(n))
  const title = t('tree.of', { name: name(root) })
  const stage = (
    <>
      <div className="absolute inset-x-0 bottom-0 top-(--safe-top) wide:top-0"><TreeStage tree={tree} camera={camera} label={title} help={t('tree.help')} selected={chosen?.id ?? null} onSelect={p => sheet.open(p)}
        inset={!chosen ? { top: wide ? 0 : 44, bottom: TOOLS } : wide ? { right: 25 * 17 } : { top: 40, bottom: peek }}
        nameOf={n => [name(n), yearsOf(index.person.get(n)!)].filter(Boolean).join(', ')}
        handleLabel={(h, n) => t(`tree.${h.branch}.${h.open ? 'close' : 'open'}`, { name: name(n.id), n: h.count })}
        renderHandle={h => <span className="branch-mark" data-open={h.open || undefined}>{h.open ? <Icon name="minus" className="size-3" /> : `+${h.count}`}</span>}
        renderCard={(n, { selected }) => {
          const p = index.person.get(n.id)!
          return (
            <span className="print" data-root={n.role === 'root' || undefined} data-chosen={selected || undefined}>
              <Portrait person={p} room={1.45} className="print-face text-3xl" />
              <span className="print-text">
                <span className="print-name">{wide ? nameOf(p) : shortName(p)}</span>
                <span className="print-years">{yearsOf(p)}{touches('person', p.id) && <Icon name="edit" className="ml-1 inline size-3.5 align-[-2px]" />}</span>
              </span>
            </span>
          )
        }} /></div>
      <div className="tree-tools absolute inset-x-3 bottom-3 flex items-center gap-2 wide:inset-x-6 wide:bottom-5">
        <Button size="md" onClick={toggleWhole}>{t(tree.whole ? 'tree.near' : 'tree.whole')}</Button>
        {root !== me && <Button size="md" onClick={() => navigate(href('tree'))}>{t('tree.me')}</Button>}
        <span className="flex-1" />
        {wide
          ? <><IconButton size="md" variant="secondary" icon="minus" label={t('tree.out')} onClick={() => camera.current?.zoomBy(1 / 1.4)} /><IconButton size="md" variant="secondary" icon="plus" label={t('tree.in')} onClick={() => camera.current?.zoomBy(1.4)} /></>
          : <IconButton size="md" variant="secondary" icon="search" label={t('search')} onClick={() => search.open()} />}
        <IconButton size="md" variant="secondary" icon="scan" label={t('tree.fit')} onClick={() => camera.current?.fit()} />
        <IconButton size="md" variant="secondary" icon="target" label={t('tree.center')} onClick={() => camera.current?.home()} />
      </div>
      {chosen && (
        <Sheet title={nameOf(chosen)} hideTitle peek={peek} wide="side" onClose={sheet.close}>
          <PersonSheet key={chosen.id} person={chosen} />
        </Sheet>
      )}
    </>
  )
  if (wide) return <div className="flex h-full flex-col"><Head title={t('nav.tree')} about={title} /><div className="relative min-h-0 flex-1">{stage}</div></div>
  return <>{stage}<h1 className="pointer-events-none absolute left-2 top-[calc(0.375rem+var(--safe-top))] max-w-[calc(100%-1rem)] truncate rounded-md bg-page/85 px-2 py-1 text-[0.95rem] font-medium text-soft">{title}</h1></>
}
