/** The frame of the mock-up: the bar at its edge, the page in it, and what lies over the page. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSettings, type Lang } from '../src/SettingsContext'
import { LOOKS, MODES, type Look } from '../src/look'
import { screensOf } from './looks'
import { MEMBERS, PASSWORD, type Role } from './model/seed'
import { useReset, useSession, useToasts } from './model/store'
import { FrameContext, WIDE_FROM } from '../src/hub/frame'
import { closeTop, href, navigate, useRoute, type Overlay, type Screen } from '../src/hub/route'
import { useText, type TextKey } from './texts'

export type Size = 'fill' | 'phone'
const ROLES: Role[] = ['admin', 'editor', 'viewer']

export function Mockup({ look, startSize }: { look: Look; startSize: Size }) {
  const [size, setSize] = useState(startSize)
  const [narrow, setNarrow] = useState(innerWidth < 700)
  const frame = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const watch = new ResizeObserver(() => { setBox({ width: frame.current!.clientWidth, height: frame.current!.clientHeight }); setNarrow(innerWidth < 700) })
    watch.observe(frame.current!)
    return () => watch.disconnect()
  }, [])
  // Esc does what the back button does. The pieces that need the key themselves have taken it by then.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && closeTop()) e.preventDefault() }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  const phone = size === 'phone' && !narrow
  return (
    <div className="mock">
      <Bar look={look} size={size} setSize={setSize} narrow={narrow} />
      <div ref={frame} data-arrangement={look} data-size={box.width >= WIDE_FROM ? 'wide' : 'phone'} className={`mock-frame ${phone ? 'as-phone' : ''}`}>
        {box.width > 0 && <FrameContext.Provider value={box}><Design look={look} /></FrameContext.Provider>}
      </div>
    </div>
  )
}

function Design({ look }: { look: Look }) {
  const S = screensOf(look)
  const { screen, id, over } = useRoute()
  const { role } = useSession()
  const { toasts, forget } = useToasts()
  const t = useText()
  if (screen === 'invite') return <S.Invite />
  if (!role || screen === 'signin') return <S.SignIn />

  const page: Record<Exclude<Screen, 'history' | 'signin' | 'invite' | 'members' | 'documents' | 'connections'>, ReactNode> = {
    home: <S.Home />, tree: <S.Tree />, people: <S.People />, person: <S.PersonPage key={id} />, photos: <S.Photos />, events: <S.Events />, event: <S.EventPage key={id} />,
    draft: <S.Draft />, review: id ? <S.ReviewOne key={id} /> : <S.ReviewList />, settle: <S.Settle />, send: <S.Send />,
  }
  const layer = (name: Overlay, value: string): ReactNode => {
    switch (name) {
      case 'photo': return <S.Viewer onClose={closeTop} />
      case 'edit': return <S.EditSheet key={value} target={value} onClose={closeTop} />
      case 'search': return <S.SearchSheet onClose={closeTop} />
      case 'message': return <S.MessageSheet what={value} onClose={closeTop} />
      case 'who': return <S.WhoSheet face={Number(value)} onClose={closeTop} />
      case 'menu': return <S.MenuSheet onClose={closeTop} />
      case 'sheet': return null          // belongs to the tree, which stays in use behind it
    }
  }
  const layers = [...over].filter(([name]) => name !== 'sheet')
  return (
    <S.Around>
      <div className="h-full" inert={layers.length > 0}><S.Shell>{page[screen === 'members' || screen === 'documents' || screen === 'connections' ? 'home' : screen === 'history' ? 'review' : screen]}</S.Shell></div>
      {/* Each in the order it was opened; only the last one can be reached. */}
      {layers.map(([name, value], i) => <div key={name} inert={i < layers.length - 1} className="absolute inset-0 isolate overflow-clip" style={{ zIndex: 40 + i }}>{layer(name, value)}</div>)}
      {/* On top, because the buttons that finish something are at the bottom. */}
      <div role="status" className="toasts pointer-events-none absolute inset-x-3 top-[calc(3.5rem+var(--safe-top))] z-[90] flex flex-col items-center gap-2">
        {toasts.map(m => (
          <p key={m.id} className="pointer-events-auto flex min-h-12 max-w-md items-center gap-3 rounded-lg border border-edge bg-popover py-2 pl-4 pr-2 text-ink shadow-xl">
            <span className="flex-1">{m.text}</span>
            {m.undo && <button type="button" className="min-h-control-sm rounded px-3 font-semibold text-link" onClick={() => { m.undo!(); forget(m.id) }}>{t('undo')}</button>}
          </p>
        ))}
      </div>
    </S.Around>
  )
}

/** Style, dark or light, role, size, language, and a short way to each screen. In its own plain clothes, whatever the look. */
function Bar({ look, size, setSize, narrow }: { look: Look; size: Size; setSize: (s: Size) => void; narrow: boolean }) {
  const t = useText()
  const { lang, setLang, setNameOrder, setLook, mode, setMode } = useSettings()
  const { role, become } = useSession()
  const reset = useReset()
  const { screen } = useRoute()
  const [open, setOpen] = useState(false)
  const asRole = (r: Role) => { become(r); if (screen !== 'tree' && screen !== 'people' && screen !== 'person' && screen !== 'photos' && screen !== 'events' && screen !== 'event') navigate(href('home'), { replace: true }) }
  const go = (to: string) => {
    const [screen] = to.split('/')
    if (screen === 'review' && role !== 'admin') become('admin')
    if ((screen === 'settle' || screen === 'draft') && role !== 'editor') become('editor')
    navigate(`#/${to}`)
    setOpen(false)
  }
  const JUMPS: [string, TextKey][] = [['signin', 'bar.signin'], ['invite', 'bar.invite'], ['home', 'nav.home'], ['tree', 'nav.tree'], ['person/11', 'bar.person'], ['photos', 'nav.photos'], ['events', 'nav.events'], ['draft', 'nav.draft'], ['review', 'nav.review'], ['review/p1', 'bar.reviewOne'], ['settle', 'bar.settle'], ['send', 'nav.send']]
  const group = (label: string, content: ReactNode) => <div role="group" aria-label={label} className="flex flex-wrap items-center"><span className="label">{label}</span>{content}</div>
  const choice = (on: boolean, text: string, onClick: () => void, key: string) => <button key={key} type="button" data-set={key} aria-pressed={on} onClick={onClick}>{text}</button>
  const all = (
    <>
      {group(t('bar.look'), LOOKS.map(l => choice(l === look, t(`look.${l}`), () => setLook(l), l)))}
      {group(t('mode'), MODES.map(m => choice(m === mode, t(`mode.${m}`), () => setMode(m), m)))}
      {group(t('bar.role'), ROLES.map(r => choice(r === role, t(`role.${r}`), () => asRole(r), r)))}
      {!narrow && group(t('bar.size'), <>{choice(size === 'fill', t('bar.fill'), () => setSize('fill'), 'fill')}{choice(size === 'phone', t('bar.phone'), () => setSize('phone'), 'phone')}</>)}
      {group(t('bar.lang'), (['hu', 'en'] as Lang[]).map(l => choice(l === lang, l.toUpperCase(), () => { setLang(l); setNameOrder(l) }, l)))}
      <select aria-label={t('bar.screens')} value="" onChange={e => go(e.target.value)}>
        <option value="">{t('bar.screens')}</option>
        {JUMPS.map(([to, label]) => <option key={to} value={to}>{t(label)}</option>)}
      </select>
      <button type="button" onClick={() => { reset(); navigate(href('home')) }}>{t('bar.reset')}</button>
      {(screen === 'signin' || !role) && <span className="label">{t('bar.password', { login: MEMBERS.admin.login, password: PASSWORD })}</span>}
    </>
  )
  return (
    <aside className={`mock-bar ${narrow ? 'narrow' : ''}`} aria-label={t('bar.title')}>
      {narrow
        ? <><button type="button" className="toggle" aria-expanded={open} aria-label={t('bar.open')} onClick={() => setOpen(!open)}>{t('bar.title')}: {t(`look.${look}`)}, {t(`mode.${mode}`).toLowerCase()}{role ? ` · ${t(`role.${role}`)}` : ''} {open ? '▴' : '▾'}</button>{open && all}</>
        : <><strong>{t('bar.title')}</strong>{all}</>}
    </aside>
  )
}
