import type { FormEvent, ReactNode } from 'react'
import { useState } from 'react'
import type { Line } from '../../../src/familyLines'
import { lineColour } from '../../../src/lineMarks'
import { ringParts } from '../../../src/lineStrands'
import { Button, Checkbox, Field, Input } from '../../../src/ui'
import { MEMBERS } from '../../model/seed'
import { useFamily, useNameOf, useSession } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { shortName } from '../../parts/people'
import { href, navigate } from '../../../src/hub/route'
import { useText } from '../../texts'

/** The four lines come from outside and meet at the bust: what the hub is, before anybody has seen a photo of the family. */
function Confluence() {
  const wide = useWide(), [w, h, r] = wide ? [720, 900, 118] : [390, 290, 52]
  const x = w / 2, y = wide ? h * 0.46 : 176, pitch = wide ? 26 : 14, strand = wide ? 20 : 11
  const from = wide ? [40, 215, 505, 680] : [28, 122, 268, 362]
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full" fill="none">
      {from.map((a, i) => { const b = x + (i - 1.5) * pitch, bend = (y - r) * 0.52; return <path key={i} d={`M${a} -10V${bend * 0.35}C${a} ${bend * 1.25} ${b} ${bend * 0.75} ${b} ${bend * 1.7}V${h + 10}`} stroke={lineColour(i as Line)} strokeWidth={strand} /> })}
      <circle cx={x} cy={y} r={r + strand} fill="var(--color-page)" />
      {ringParts([0, 1, 2, 3], x, y, r).map(p => <path key={p.line} d={p.d} stroke={lineColour(p.line)} strokeWidth={strand * 0.75} />)}
      <foreignObject x={x - r * 0.62} y={y - r * 0.62} width={r * 1.24} height={r * 1.24}><span className="bust block size-full text-ink" /></foreignObject>
    </svg>
  )
}

function Cover({ onSubmit, children }: { onSubmit: (e: FormEvent) => void; children: ReactNode }) {
  const t = useText()
  return (
    <main className="flex h-full flex-col overflow-y-auto wide:flex-row">
      <div className="relative min-h-60 flex-1 overflow-clip bg-page"><Confluence /></div>
      <form onSubmit={onSubmit} noValidate className="relative z-10 w-full bg-sheet px-6 pt-5 pb-[calc(1.25rem+var(--safe-bottom))] wide:grid wide:w-[46%] wide:max-w-[44rem] wide:shrink-0 wide:content-center wide:px-[clamp(3rem,7vw,8rem)]">
        <p className="mb-1 font-semibold text-soft">{t('app.name')}</p>
        {children}
      </form>
    </main>
  )
}
const TITLE = 'mb-5 text-[1.8rem] font-semibold leading-tight tracking-[-0.02em]'

export function SignIn() {
  const t = useText()
  const { signIn } = useSession()
  const [name, setName] = useState(''), [password, setPassword] = useState(''), [show, setShow] = useState(false)
  const [error, setError] = useState<ReturnType<typeof signIn>>(null)
  function submit(e: FormEvent) {
    e.preventDefault()
    const problem = signIn(name, password)
    setError(problem)
    if (!problem) navigate(href('home'), { replace: true })
  }
  return (
    <Cover onSubmit={submit}>
      <h1 className={TITLE}>{t('signin.title')}</h1>
      <div className="space-y-4">
        <Field label={t('signin.name')}>{ids => <Input {...ids} autoComplete="username" autoCapitalize="none" value={name} onChange={e => setName(e.target.value)} />}</Field>
        <Field label={t('signin.password')} error={error && <span role="alert">{t(`signin.${error}`)}</span>}>{ids => <Input {...ids} type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />}</Field>
        <Checkbox label={t('signin.show')} checked={show} onChange={e => setShow(e.target.checked)} className="min-h-control" />
        <Button type="submit" variant="primary" size="md" className="w-full">{t('signin.go')}</Button>
      </div>
      <a href={href('invite')} className="mt-3 flex min-h-11 items-center justify-center font-medium text-link underline underline-offset-4">{t('signin.invited')}</a>
      <p className="mt-1 text-center text-sm text-soft text-balance">{t('signin.forgot')}</p>
    </Cover>
  )
}

/** What an invitation link opens: a password is all that is needed. */
export function Invite() {
  const t = useText(), nameOf = useNameOf()
  const { person } = useFamily()
  const { become, checkPassword } = useSession()
  const [password, setPassword] = useState(''), [again, setAgain] = useState('')
  const [problem, setProblem] = useState<ReturnType<typeof checkPassword>>(null)
  function submit(e: FormEvent) {
    e.preventDefault()
    const found = checkPassword(password, again)
    setProblem(found)
    if (!found) { become('editor'); navigate(href('home'), { replace: true }) }
  }
  const first = problem && problem.error !== 'differs' ? <span role="alert">{problem.error === 'short' ? t('invite.short', { n: problem.missing }) : t('invite.common')}</span> : null
  return (
    <Cover onSubmit={submit}>
      <h1 className={TITLE}>{t('invite.title', { name: shortName(person.get(MEMBERS.editor.person)) })}</h1>
      <p className="mb-6 text-soft">{t('invite.text', { by: nameOf(person.get(MEMBERS.admin.person)) })}</p>
      <div className="space-y-4">
        <Field label={t('invite.password')} hint={t('invite.hint')} error={first}>{ids => <Input {...ids} type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} />}</Field>
        <Field label={t('invite.again')} error={problem?.error === 'differs' ? <span role="alert">{t('invite.differs')}</span> : null}>{ids => <Input {...ids} type="password" autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} />}</Field>
        <Button type="submit" variant="primary" size="md" className="w-full">{t('invite.go')}</Button>
      </div>
    </Cover>
  )
}
