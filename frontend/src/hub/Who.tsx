/** Who is this? For a face without a name, or for a place on a photo that somebody has just marked. What a viewer says waits for the review, what an editor says goes into the draft. */
import { useState } from 'react'
import { useT } from '../SettingsContext'
import { Button, SearchField } from '../ui'
import { ApiError, DRAFT_FROZEN, photoUrl } from './api'
import { useContribute, useFamily, useMe, useNameFace, usePhoto, useSentFaces } from './data'
import { useWhyNot } from './Give'
import { PersonRow, Portrait } from './people'
import { lineOf, usePeopleCalled } from './Person'
import { Sheet } from './Sheet'
import { Problem, say } from './states'

const MOST = 30

export function WhoSheet({ face: which, photo: photoId, onClose }: { /** Its number, or the four numbers of a box in pixels of the photo. */ face: string; photo: number; onClose: () => void }) {
  const t = useT(), { role } = useMe(), viewer = role === 'viewer', whyNot = useWhyNot()
  const marked = !viewer && which.includes(',') ? which.split(',').map(Number) : null, number = marked ? NaN : Number(which)
  const photo = usePhoto(photoId), face = photo.data?.faces.find(f => f.id === number), family = useFamily()
  const contribute = useContribute(), nameFace = useNameFace(), [, markSent] = useSentFaces()
  const [query, setQuery] = useState(''), [chosen, setChosen] = useState<number | null>(null), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string | null>(null)
  const found = usePeopleCalled(query), name = query.trim()
  const error = photo.error ?? family.error ?? (photo.data && !face && !marked ? new ApiError(404) : null)
  if (!photo.data || !(face || marked) || !family.data) return <Sheet title={t('hub.who.title')} onClose={onClose}><div className="px-5 pb-8">{error ? <Problem error={error} retry={() => { photo.refetch(); family.refetch() }} /> : <p role="status" className="text-soft">{t('hub.loading')}</p>}</div></Sheet>
  const { tree } = photo.data, person = chosen == null ? undefined : family.data.person.get(chosen)

  async function answer(who: { person: number } | { name: string }) {
    setBusy(true); setWrong(null)
    try {
      if (viewer) { await contribute(tree, { kind: 'identify', photo: photoId, box: face!.box, ...who }); markSent(number) }
      else if ('person' in who) await nameFace(family.data!.whole.tree, who.person, marked ? { photo: photoId, box: marked } : { face: number })
      onClose()
      say(t(viewer ? 'hub.give.arrived' : role === 'editor' ? 'hub.edit.inDraft' : 'hub.edit.inTree'))
    } catch (e) { setWrong(`${t('hub.give.notSent')} ${e instanceof ApiError && e.detail === DRAFT_FROZEN ? t('hub.edit.frozen') : whyNot(e)}`) } finally { setBusy(false) }
  }
  return (
    <Sheet title={t('hub.who.title')} onClose={onClose}>
      <div className="px-5 pb-6">
        <div className="mb-4 flex items-center gap-4">
          {face ? <Portrait plain project={tree} face={face.id} name={{ is_placeholder: true }} className="size-24 shrink-0 rounded-md" /> : <Cut src={photoUrl(tree, photoId, 1280)} width={photo.data.photo.width} box={marked!} />}
          <p className="min-w-0 text-sm text-soft">{t(viewer ? 'hub.give.waits' : role === 'editor' ? 'hub.edit.draft' : 'hub.edit.live')}</p>
        </div>
        {wrong && <p role="alert" className="mb-3 rounded-lg border border-danger px-3 py-2">{wrong}</p>}
        {person ? (
          <>
            <p className="font-medium">{t('hub.who.confirm')}</p>
            <PersonRow project={family.data.whole.tree} person={lineOf(family.data, person)} />
            <div className="buttons mt-3">
              <Button size="md" className="flex-1" disabled={busy} onClick={() => setChosen(null)}>{t('hub.who.no')}</Button>
              <Button size="md" variant="primary" className="flex-1" busy={busy} onClick={() => answer({ person: person.id })}>{t(viewer ? 'hub.who.yes' : 'hub.who.yesName')}</Button>
            </div>
          </>
        ) : (
          <>
            <SearchField size="md" label={t('hub.who.name')} value={query} onChange={setQuery} maxLength={300} className="mb-2" />
            {viewer && name && <Button size="md" className="mb-2 h-auto! min-h-control w-full whitespace-normal! py-2 [overflow-wrap:anywhere]" busy={busy} onClick={() => answer({ name })}>{t(found.length ? 'hub.who.other' : 'hub.who.send', { name })}</Button>}
            {!found.length && !viewer && <p className="py-4 text-soft">{t('hub.find.none', { q: name })}</p>}
            <ul>{found.slice(0, MOST).map(p => <li key={p.id}><PersonRow project={family.data!.whole.tree} person={lineOf(family.data!, p)} onPick={() => setChosen(p.id)} /></li>)}</ul>
            {found.length > MOST && <p className="py-3 text-sm text-soft">{t('hub.find.cut', { n: found.length - MOST })}</p>}
          </>
        )}
      </div>
    </Sheet>
  )
}

/** What is inside the box, 96 px wide. */
const Cut = ({ src, width, box: [x1, y1, x2] }: { src: string; width: number; box: number[] }) => {
  const f = 96 / (x2 - x1)
  return <span aria-hidden="true" className="relative block size-24 shrink-0 overflow-hidden rounded-md bg-raised"><img src={src} alt="" className="absolute h-auto max-w-none" style={{ width: width * f, left: -x1 * f, top: -y1 * f }} /></span>
}
