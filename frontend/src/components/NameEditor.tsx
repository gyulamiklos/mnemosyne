import { useT } from '../SettingsContext'
import { Field, Input } from '../ui'
import type { ControlSize } from '../ui/Button'
import { FIELD, FIELD_SM } from '../ui/Field'
import VocabInput from './VocabInput'

export interface NameParts {
  title: string
  last_name: string
  first_name: string
  middle_name: string
  nickname: string
}

export function deriveDisplayName(parts: NameParts): string {
  return [parts.title, parts.first_name, parts.middle_name, parts.last_name]
    .map(s => s.trim())
    .filter(Boolean)
    .join(' ')
}

export function namePartsFromPerson(p: {
  title?: string | null
  last_name?: string | null
  first_name?: string | null
  middle_name?: string | null
  nickname?: string | null
}): NameParts {
  return {
    title: p.title ?? '',
    last_name: p.last_name ?? '',
    first_name: p.first_name ?? '',
    middle_name: p.middle_name ?? '',
    nickname: p.nickname ?? '',
  }
}

// Offered before the project has any titles of its own; a title already used
// here outranks them, because it carries a count and these do not.
const TITLE_SUGGESTIONS = ['Dr.', 'Prof.', 'Sr.', 'Jr.', 'Rev.', 'PhD', 'MD', 'Esq.'] as const

export default function NameEditor({ value, onChange, autoFocus = false, size = 'sm' }: {
  value: NameParts
  onChange: (v: NameParts) => void
  autoFocus?: boolean
  size?: ControlSize
}) {
  const t = useT()
  const text = (part: keyof NameParts, label: string, placeholder?: string, focus = false) => (
    <Field label={label}>
      {ids => <Input {...ids} size={size} name={part} autoFocus={focus} autoComplete="off" value={value[part]} placeholder={placeholder} onChange={e => onChange({ ...value, [part]: e.target.value })} />}
    </Field>
  )

  return (
    <div className={size === 'md' ? 'space-y-3.5' : 'space-y-1.5'}>
      <div className={`grid grid-cols-2 ${size === 'md' ? 'gap-x-6 gap-y-3.5' : 'gap-1.5'}`}>
        {text('first_name', t('nameEditor.firstName'), undefined, autoFocus)}
        {text('last_name', t('nameEditor.lastName'))}
        {text('middle_name', t('nameEditor.middleName'))}
        {text('nickname', t('nameEditor.nickname'), t('nameEditor.nicknamePh'))}
      </div>
      <Field label={t('nameEditor.titleSuffix')}>
        {ids => (
          <VocabInput field="title" ids={ids} seed={TITLE_SUGGESTIONS} value={value.title} onChange={title => onChange({ ...value, title })}
            placeholder={t('nameEditor.titlePh')} className={size === 'md' ? FIELD : FIELD_SM} />
        )}
      </Field>
    </div>
  )
}
