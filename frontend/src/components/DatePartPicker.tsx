/** A year, then its month, then its day: a partial ISO date (`YYYY`, `YYYY-MM` or `YYYY-MM-DD`). */
import { monthNames, useDateLocale, useT } from '../SettingsContext'
import { Input, Select } from '../ui'
import type { ControlSize } from '../ui/Button'
import type { FieldIds } from '../ui/Field'

export function DatePartPicker({ value, onChange, size = 'sm', field }: {
  value: string
  onChange: (v: string) => void
  size?: ControlSize
  /** From the Field around it; its label belongs to the year. */
  field?: FieldIds
}) {
  const t = useT()
  const dateLocale = useDateLocale()
  const [yr = '', mo = '', dy = ''] = value ? value.split('-') : []
  const days = (y: string, m: string) => new Date(parseInt(y), parseInt(m), 0).getDate()

  function update(y: string, m: string, d: string) {
    if (!y) onChange('')
    else if (!m) onChange(y)
    else onChange([y, m, ...(d && parseInt(d) <= days(y, m) ? [d] : [])].join('-'))
  }

  return (
    <div className="flex gap-1.5 items-center flex-wrap">
      <span className={size === 'md' ? 'w-24' : 'w-16'}>
        <Input {...field} size={size} type="number" value={yr} onChange={e => update(e.target.value, mo, dy)}
          placeholder={t('timeline.yearPh')} min={1000} max={2100} className="[appearance:textfield]" />
      </span>
      {yr && (
        <Select size={size} value={mo} aria-label={t('timeline.monthPh')} onChange={e => update(yr, e.target.value, dy)}>
          <option value="">{t('timeline.monthPh')}</option>
          {monthNames(dateLocale).map((m, i) => <option key={i} value={String(i + 1).padStart(2, '0')}>{m}</option>)}
        </Select>
      )}
      {yr && mo && (
        <Select size={size} value={dy} aria-label={t('timeline.dayPh')} onChange={e => update(yr, mo, e.target.value)}>
          <option value="">{t('timeline.dayPh')}</option>
          {Array.from({ length: days(yr, mo) }, (_, i) => i + 1).map(d => (
            <option key={d} value={String(d).padStart(2, '0')}>{d}.</option>
          ))}
        </Select>
      )}
    </div>
  )
}
