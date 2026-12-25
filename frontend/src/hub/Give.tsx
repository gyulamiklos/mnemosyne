/** What a viewer knows better: a story or a correction, about somebody or about a photo. It waits for the review. */
import { useRef, useState, type FormEvent } from 'react'
import { useT } from '../SettingsContext'
import { Button, Field, Input, Segmented, Select } from '../ui'
import { ApiError } from './api'
import { useKept, useMe, usePerson, usePhoto, useContribute } from './data'
import { readDate } from './dates'
import { valueOf } from './Edit'
import { useDate, useNameOf } from './people'
import { useOverlay } from './route'
import { Sheet } from './Sheet'
import { Problem, say } from './states'
import { PERSON_FIELDS, type OnePerson, type OnePhoto } from './types'

/** Opens the sheet about `person:40` or `photo:12`. Nothing for whoever can change the tree themselves. */
export function useGive(about: string): (() => void) | null {
  const { role } = useMe(), give = useOverlay('give')
  return role === 'viewer' ? () => give.open(about) : null
}

/** Why something a viewer or an editor sent has not arrived. */
export function useWhyNot() {
  const t = useT()
  return (error: unknown) => {
    const status = error instanceof ApiError ? error.status : 500
    return t(status === 0 ? 'hub.offline' : status === 404 ? 'hub.gone' : status === 507 ? 'hub.send.full' : status === 409 ? 'hub.edit.again' : 'hub.error')
  }
}

type Kind = 'story' | 'correction'
interface Written { kind: Kind; text: string; field: string; value: string; reason: string }
const EMPTY: Written = { kind: 'story', text: '', field: '', value: '', reason: '' }
const AREA = 'w-full rounded-lg border border-edge bg-raised px-3 py-2 focus:outline-2 focus:-outline-offset-1 focus:outline-focus'

export function GiveSheet({ about, onClose }: { about: string; onClose: () => void }) {
  const t = useT(), nameOf = useNameOf(), date = useDate(), whyNot = useWhyNot(), send = useContribute()
  const [, what, number] = about.match(/^(person|photo):(\d+)$/) ?? [], id = Number(number ?? NaN), isPerson = what === 'person'
  const person = usePerson(isPerson ? id : NaN), photo = usePhoto(isPerson ? NaN : id), one = isPerson ? person : photo
  const [written, keep] = useKept<Written>(['written', about], EMPTY), { kind, text, field, value, reason } = written
  const set = (to: Partial<Written>) => keep({ ...written, ...to })
  const [busy, setBusy] = useState(false), [tried, setTried] = useState(false), [wrong, setWrong] = useState<string | null>(null), form = useRef<HTMLFormElement>(null)
  const data = one.data, title = person.data && !person.data.person.is_placeholder ? nameOf(person.data.person) : t(isPerson ? 'hub.give.open' : 'hub.give.photo')
  if (!data) return <Sheet title={title} onClose={onClose}><div className="px-5 pb-8">{one.error || !what ? <Problem error={one.error ?? new ApiError(404)} retry={() => one.refetch()} /> : <p role="status" className="text-soft">{t('hub.loading')}</p>}</div></Sheet>

  const fields = isPerson ? [...PERSON_FIELDS, 'other'] : ['people', 'date', 'other']
  const now = (f: string): string => {
    if (f === 'other' || !f) return ''
    if (isPerson) return valueOf((data as OnePerson).person, f as typeof PERSON_FIELDS[number])
    const { photo, faces } = data as OnePhoto
    return f === 'date' ? photo.date ?? '' : [...new Map(faces.flatMap(({ person: p }) => p ? [[p.id, nameOf(p)] as const] : [])).values()].join(', ')
  }
  const seen = now(field), isDay = field.endsWith('date')
  async function submit(e: FormEvent) {
    e.preventDefault()
    setTried(true); setWrong(null)
    if (kind === 'story' ? !text.trim() : !field || !value.trim()) { requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid]')?.focus()); return }
    const subject = isPerson ? { person: id } : { photo: id }
    setBusy(true)
    try {
      await send(data!.tree, kind === 'story' ? { kind, ...subject, text: text.trim() }
        : { kind, ...subject, field, ...(seen ? { seen } : {}), value: isDay ? readDate(value) : value.trim(), ...(reason.trim() ? { reason: reason.trim() } : {}) })
      keep(EMPTY)
      onClose()
      say(t('hub.give.arrived'))
    } catch (error) { setWrong(`${t('hub.give.notSent')} ${whyNot(error)}`) } finally { setBusy(false) }
  }
  const missing = (is: boolean, key: string) => tried && is ? t(key) : null
  return (
    <Sheet title={title} onClose={onClose} footer={<>
      <Button size="md" onClick={onClose}>{t('hub.cancel')}</Button>
      <Button size="md" variant="primary" type="submit" form="give" busy={busy}>{t('hub.give.send')}</Button></>}>
      <form ref={form} id="give" onSubmit={submit} noValidate className="grid gap-4 px-5 pb-6">
        <Segmented<Kind> label={t('hub.give.what')} value={kind} onChange={k => { set({ kind: k }); setTried(false) }} className="w-full *:h-control! *:flex-1" options={[{ value: 'story', label: t('hub.give.aStory') }, { value: 'correction', label: t('hub.give.aCorrection') }]} />
        {wrong && <p role="alert" className="rounded-lg border border-danger px-3 py-2">{wrong}</p>}
        {kind === 'story' ? (
          <Field label={t(isPerson ? 'hub.give.tell' : 'hub.give.tellPhoto')} hint={t('hub.give.waits')} error={missing(!text.trim(), 'hub.give.writeFirst')}>
            {ids => <textarea {...ids} name="story" rows={7} maxLength={20_000} value={text} onChange={e => set({ text: e.target.value })} className={AREA} />}
          </Field>
        ) : (
          <>
            <Field label={t('hub.give.whatWrong')} error={missing(!field, 'hub.give.pickFirst')}>
              {ids => <Select {...ids} name="field" size="md" className="w-full" value={field} onChange={e => set({ field: e.target.value, value: '' })}>
                <option value="">{t('hub.give.pick')}</option>
                {fields.map(f => <option key={f} value={f}>{t(`hub.field.${f}`)}</option>)}
              </Select>}
            </Field>
            {field && field !== 'other' && <p><span className="block text-sm text-soft">{t('hub.give.now')}</span><span className="font-medium">{(isDay ? date(seen) : seen) || t('hub.give.nothing')}</span></p>}
            {field && <Field label={t('hub.give.right')} hint={isDay ? t('hub.edit.dateHint') : undefined} error={missing(!value.trim(), 'hub.give.writeFirst')}>
              {ids => field === 'people' || field === 'other' ? <textarea {...ids} name="value" rows={3} maxLength={5000} value={value} onChange={e => set({ value: e.target.value })} className={AREA} />
                : <Input {...ids} name="value" autoComplete="off" maxLength={300} value={value} onChange={e => set({ value: e.target.value })} />}
            </Field>}
            {field && <Field label={t('hub.give.reason')} hint={t('hub.give.waits')}>{ids => <Input {...ids} name="reason" autoComplete="off" maxLength={5000} value={reason} onChange={e => set({ reason: e.target.value })} />}</Field>}
          </>
        )}
      </form>
    </Sheet>
  )
}
