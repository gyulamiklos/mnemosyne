import { useState, type FormEvent } from 'react'
import { Door, DOOR_TITLE } from '../../../src/hub/Door'
import { Button, Checkbox, Field, Input } from '../../../src/ui'
import { MEMBERS } from '../../model/seed'
import { useFamily, useNameOf, useSession } from '../../model/store'
import { shortName } from '../../parts/people'
import { href, navigate } from '../../../src/hub/route'
import { useText } from '../../texts'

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
    <Door onSubmit={submit}>
      <h1 className={DOOR_TITLE}>{t('signin.title')}</h1>
      <div className="space-y-4">
        <Field label={t('signin.name')}>{ids => <Input {...ids} autoComplete="username" autoCapitalize="none" value={name} onChange={e => setName(e.target.value)} />}</Field>
        <Field label={t('signin.password')} error={error && <span role="alert">{t(`signin.${error}`)}</span>}>{ids => <Input {...ids} type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />}</Field>
        <Checkbox label={t('signin.show')} checked={show} onChange={e => setShow(e.target.checked)} className="min-h-control" />
        <Button type="submit" variant="primary" size="md" className="w-full">{t('signin.go')}</Button>
      </div>
      <a href={href('invite')} className="mt-3 flex min-h-11 items-center justify-center font-medium text-link">{t('signin.invited')}</a>
      <p className="mt-1 text-center text-sm text-soft text-balance">{t('signin.forgot')}</p>
    </Door>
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
    <Door onSubmit={submit}>
      <h1 className={DOOR_TITLE}>{t('invite.title', { name: shortName(person.get(MEMBERS.editor.person)) })}</h1>
      <p className="mb-6 text-soft">{t('invite.text', { by: nameOf(person.get(MEMBERS.admin.person)) })}</p>
      <div className="space-y-4">
        <Field label={t('invite.password')} hint={t('invite.hint')} error={first}>{ids => <Input {...ids} type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} />}</Field>
        <Field label={t('invite.again')} error={problem?.error === 'differs' ? <span role="alert">{t('invite.differs')}</span> : null}>{ids => <Input {...ids} type="password" autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} />}</Field>
        <Button type="submit" variant="primary" size="md" className="w-full">{t('invite.go')}</Button>
      </div>
    </Door>
  )
}
