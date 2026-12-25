import type { FormEvent, ReactNode } from 'react'
import { useState } from 'react'
import { Button, Checkbox, Field, Input } from '../../../src/ui'
import { MEMBERS } from '../../model/seed'
import { useFamily, useNameOf, useSession } from '../../model/store'
import { shortName } from '../../parts/people'
import { href, navigate } from '../../../src/hub/route'
import { useText } from '../../texts'

/** The closed album: its dark cover with the bust as a medallion, and no photograph of the family yet. */
function Cover({ onSubmit, children }: { onSubmit: (e: FormEvent) => void; children: ReactNode }) {
  const t = useText()
  return (
    <main className="flex h-full flex-col overflow-y-auto wide:flex-row">
      <div className="on-photo grid flex-1 place-content-center justify-items-center gap-5 bg-leaf pt-[calc(1.75rem+var(--safe-top))] pb-7">
        <span aria-hidden="true" className="grid h-30 w-25 place-items-center rounded-[50%] bg-white text-[oklch(.38_.13_325)] wide:h-72 wide:w-60"><span className="bust size-18 wide:size-44" /></span>
        <span className="font-title text-[1.6rem] font-medium wide:text-[2.4rem]">{t('app.name')}</span>
      </div>
      <form onSubmit={onSubmit} noValidate className="w-full bg-page px-6 pt-7 pb-[calc(1.25rem+var(--safe-bottom))] wide:my-auto wide:w-[46%] wide:max-w-[44rem] wide:shrink-0 wide:px-[clamp(3rem,7vw,8rem)] wide:py-10">{children}</form>
    </main>
  )
}
const TITLE = 'mb-5 text-[2.1rem] font-medium leading-[1.15] tracking-[-0.01em]'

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
