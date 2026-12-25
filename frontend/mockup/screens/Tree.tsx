import { useRef } from 'react'
import { Button, Icon, IconButton } from '../../src/ui'
import { useDraft, useFamily, useNameOf, useSession } from '../model/store'
import { useFrame, useWide } from '../../src/hub/frame'
import { shortName, yearsOf } from '../parts/people'
import { Portrait } from '../parts/pictures'
import { Sheet } from '../../src/hub/Sheet'
import { href, navigate, useOverlay, useRoute } from '../../src/hub/route'
import { useText } from '../texts'
import type { Camera } from '../../src/hub/tree/camera'
import type { CardSize } from '../../src/hub/tree/layout'
import { TreeStage, useTree } from '../tree/TreeStage'
import { PersonBody } from './Person'

const PHONE: CardSize = { width: 88, height: 128, coupleGap: 10, gap: 12, rowGap: 52 }
const DESK: CardSize = { width: 132, height: 164, coupleGap: 20, gap: 26, rowGap: 68 }
/** The sheet of a chosen person rests at this height on a phone. */
const PEEK = 250
/** The row of buttons at the bottom. */
const TOOLS = 64

export function TreeScreen() {
  const t = useText(), nameOf = useNameOf()
  const wide = useWide(), { height } = useFrame()
  const index = useFamily(), { touches } = useDraft()
  const { me } = useSession(), { id } = useRoute()
  const root = index.person.has(Number(id)) ? Number(id) : me ?? index.family.start
  const sheet = useOverlay('sheet')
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
  return (
    <>
      <TreeStage tree={tree} camera={camera} label={t('tree.of', { name: name(root) })} help={t('tree.help')} selected={chosen?.id ?? null} onSelect={p => sheet.open(p)}
        inset={!chosen ? { bottom: TOOLS } : wide ? { right: 24 * 17 } : { bottom: peek }}
        nameOf={n => [name(n), yearsOf(index.person.get(n)!)].filter(Boolean).join(', ')}
        handleLabel={(h, n) => t(`tree.${h.branch}.${h.open ? 'close' : 'open'}`, { name: name(n.id), n: h.count })}
        renderHandle={h => (
          <span className={`grid h-6 min-w-6 place-items-center rounded-full border px-1 text-xs font-semibold tabular-nums ${h.open ? 'border-line bg-sheet text-soft' : 'border-edge bg-raised text-ink'}`}>
            {h.open ? <Icon name="minus" className="size-3" /> : `+${h.count}`}
          </span>
        )}
        renderCard={(n, { selected }) => {
          const p = index.person.get(n.id)!
          return (
            <span className={`flex size-full flex-col items-center overflow-hidden rounded-xl border bg-sheet px-1 pt-2 text-center ${selected ? 'border-action outline-2 outline-action' : n.role === 'root' ? 'border-edge' : 'border-line'}`}>
              <Portrait person={p} className="size-14 shrink-0 rounded-full wide:size-20" />
              <span className="mt-1 line-clamp-2 text-[0.8rem] font-semibold leading-tight wide:text-sm">{wide ? nameOf(p) : shortName(p)}</span>
              <span className="mt-auto pb-3 text-[0.76rem] leading-tight text-soft tabular-nums">{yearsOf(p)}{touches('person', p.id) && ' ✎'}</span>
            </span>
          )
        }} />
      <div className="tree-tools absolute inset-x-3 bottom-3 flex flex-wrap items-end gap-2">
        <Button size="sm" onClick={toggleWhole}>{t(tree.whole ? 'tree.near' : 'tree.whole')}</Button>
        {root !== me && <Button size="sm" onClick={() => navigate(href('tree'))}>{t('tree.me')}</Button>}
        <span className="flex-1" />
        {wide && <><IconButton variant="secondary" icon="minus" label={t('tree.out')} onClick={() => camera.current?.zoomBy(1 / 1.4)} /><IconButton variant="secondary" icon="plus" label={t('tree.in')} onClick={() => camera.current?.zoomBy(1.4)} /></>}
        <IconButton variant="secondary" icon="scan" label={t('tree.fit')} onClick={() => camera.current?.fit()} />
        <IconButton variant="secondary" icon="refresh" label={t('tree.center')} onClick={() => camera.current?.home()} />
      </div>
      {chosen && (
        <Sheet title={nameOf(chosen)} hideTitle peek={peek} wide="side" onClose={sheet.close}>
          <PersonBody person={chosen} inSheet />
        </Sheet>
      )}
    </>
  )
}
