/** Who is there decides what is drawn: the door, or the hub with the page the address names. */
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../SettingsContext'
import { SkeletonList } from '../ui'
import { Head } from './bits'
import { MeContext, useHasTree, useHome, useForgetAfterwards, useMay, useMe, useOtherMe, useSession, useWork } from './data'
import { Door } from './Door'
import { CodeSheet } from './Codes'
import { DraftBar, DraftPage, SubmitSheet, UndoSheet } from './DraftPage'
import { EditSheet } from './Edit'
import { EventPage, Events } from './Events'
import { Family, MyselfSheet, WaitingRoom } from './Family'
import { useWide } from './frame'
import { GiveSheet } from './Give'
import { History, RestoreSheet } from './History'
import { GatheringSheet } from './Gatherings'
import { Home } from './Home'
import { HubFrame } from './HubFrame'
import { Join } from './Join'
import { Later } from './Later'
import { BRAND } from './Mark'
import { LeaveSheet, MenuSheet, NameSheet, PasswordSheet, SettingsSheet, useOtherMode } from './Menu'
import { InviteSheet, Members, MemberSheet } from './Members'
import { ChooseAnother } from './NewPassword'
import { Portrait, useNameOf } from './people'
import { People, PersonPage } from './Person'
import { PhotoViewer } from './Photo'
import { Photos } from './Photos'
import { usePlaces } from './places'
import { ProposalSheet, ReviewList, ReviewOne } from './Review'
import { closeOnly, closeTop, href, navigate, openOver, useRoute, type Overlay, type Screen } from './route'
import { SearchSheet } from './Search'
import { SendPage, useSendingBehind } from './Send'
import { LookSheet } from './SentPhotos'
import { Shell } from './Shell'
import { SignIn } from './SignIn'
import { Messages, OfflineBar, Problem, say } from './states'
import { Settle, SettlingSheet } from './Settle'
import { TextSheet } from './Story'
import { TreeScreen, TreeSearch } from './Tree'
import { WhoSheet } from './Who'

/** All that shows the tree, as in the desktop app. A phone never loads it. */
const Desk = lazy(() => import('./desk/Desk'))
const DESK: Screen[] = ['tree', 'people', 'person', 'photos', 'events', 'event', 'documents', 'connections'], onDesk = (screen: Screen) => DESK.includes(screen)
/** What is on photos; and what takes seeing everything. */
const PICTURES: Screen[] = ['photos', 'events', 'event', 'connections'], ALL: Screen[] = ['documents']
/** What a hub without a tree has: the way to the first one, and the menu. */
const TREELESS: Screen[] = ['home', 'settle'], TREELESS_OVER: Overlay[] = ['menu', 'settings', 'leave', 'name', 'password']

export function App() {
  // Esc does what the back button does. The pieces that need the key themselves have taken it by then.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && closeTop()) e.preventDefault() }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  return <HubFrame>{location.pathname === '/join' ? <Join /> : location.pathname === '/family' ? <Family /> : <Hub />}</HubFrame>
}

function Hub() {
  const t = useT(), session = useSession()
  if (session.data?.password === 'choose') return <ChooseAnother name={session.data.name} />
  if (session.data?.sight === 'nothing') return <WaitingRoom name={session.data.name} />
  if (session.data) return <MeContext value={session.data}><Inside /></MeContext>
  if (session.data === null) return <SignIn />
  return session.error ? <Door><Problem error={session.error} retry={() => session.refetch()} /></Door> : <Door><p role="status" className="text-center text-soft">{t('hub.loading')}</p></Door>
}

function Inside() {
  const t = useT(), nameOf = useNameOf(), me = useMe(), may = useMay(), hasTree = useHasTree(), other = useOtherMode(), { screen: asked, id, over } = useRoute(), wide = useWide()
  // An address of what somebody does not see, kept or sent by somebody else, leads home, and so does a page that is
  // hidden; one thing on it still opens, because a person or the search leads there.
  const screen = !hasTree && !TREELESS.includes(asked) || PICTURES.includes(asked) && !may.seesPhotos || ALL.includes(asked) && !may.seesAll || !id && me.hidden?.some(h => h === asked) ? 'home' : asked
  useForgetAfterwards()
  useOtherMe()
  useSendingBehind()
  const had = useRef(hasTree)
  useEffect(() => {
    if (hasTree && !had.current) { say(t('hub.first.came')); if (asked === 'settle') navigate(href('home'), { replace: true }) }
    had.current = hasTree
  }, [hasTree, asked, t])
  const home = useHome().data, places = usePlaces(), { work } = places
  // The draft page says it itself, and so does the bar of the desk about the draft of an editor.
  const { own } = useWork(), bar = !!own?.count && own.state !== 'submitted' && screen !== 'draft' && !(wide && onDesk(screen) && me.role === 'editor')
  const mine = home?.me, name = mine ? nameOf(mine) : me.name
  const later = (place: { icon: Parameters<typeof Later>[0]['icon']; label: string }) => <Later icon={place.icon} title={place.label} />
  const here = screen === 'home' ? null : [places.tree, places.people, places.photos, places.events, places.documents, places.connections, ...work, places.connect].find(p => p?.here)?.label
  const page = (): ReactNode => {
    if (wide && onDesk(screen)) {
      const title = here ?? BRAND
      return <Suspense fallback={<><Head title={title} /><div className="px-6"><SkeletonList label={t('hub.loading')} shape="rows" /></div></>}><Desk key={me.sight} /></Suspense>
    }
    switch (screen) {
      case 'tree': return <TreeScreen />
      case 'people': return <People />
      case 'person': return <PersonPage key={id} />
      case 'photos': return <Photos />
      case 'events': return <Events />
      case 'event': return <EventPage key={id} />
      // A phone does not have these yet.
      case 'documents': return later(places.documents)
      case 'connections': return later(places.connections)
      // An address somebody has kept shows nothing that their role has no use for.
      case 'draft': case 'review': case 'history': case 'send': case 'settle': case 'members': {
        if (screen === 'settle' ? !places.connect : !work.some(p => p.to === (screen === 'history' ? 'review' : screen))) return <Home />
        return screen === 'members' ? <Members /> : screen === 'send' ? <SendPage /> : screen === 'settle' ? <Settle /> : screen === 'draft' ? <DraftPage /> : screen === 'history' ? <History /> : id ? <ReviewOne /> : <ReviewList />
      }
      default: return <Home />
    }
  }
  const layer = (overlay: Overlay, value: string): ReactNode => {
    const close = () => closeOnly(overlay, value)
    switch (overlay) {
      case 'search': return screen === 'tree' && !wide ? <TreeSearch onClose={close} /> : <SearchSheet onClose={close} />
      case 'photo': return may.seesPhotos && /^\d+$/.test(value) && <PhotoViewer id={Number(value)} onClose={close} />
      case 'text': return may.seesAll && home && <TextSheet key={value} tree={home.tree} value={value} onClose={close} />
      case 'edit': return may.edit && /^\d+$/.test(value) && <EditSheet key={value} id={Number(value)} onClose={close} />
      case 'give': return me.role === 'viewer' && <GiveSheet key={value} about={value} onClose={close} />
      // The photo is the one under it, or it is named: on a computer the viewer is not in the address.
      case 'who': { const [face, photo = over.get('photo') ?? ''] = value.split('@'); return may.send && may.seesPhotos && /^\d+(,\d+,\d+,\d+)?$/.test(face) && /^\d+$/.test(photo) && <WhoSheet key={value} face={face} photo={Number(photo)} onClose={close} /> }
      case 'message': return value === 'submit' ? may.edit && <SubmitSheet onClose={close} /> : screen === 'review' && id && me.role === 'administrator' ? <ProposalSheet key={value} id={id} what={value} onClose={close} /> : null
      case 'settling': return may.edit && <SettlingSheet key={value} what={value} onClose={close} />
      case 'undo': return may.edit && <UndoSheet key={value} id={value} onClose={close} />
      case 'restore': return me.role === 'administrator' && <RestoreSheet key={value} id={value} onClose={close} />
      case 'look': return may.edit && <LookSheet value={value} onClose={close} />
      case 'menu': return <MenuSheet onClose={close} />
      case 'settings': return <SettingsSheet onClose={close} />
      case 'leave': return <LeaveSheet onClose={close} />
      case 'invite': return me.role === 'administrator' && <InviteSheet about={value} onClose={close} />
      case 'member': return me.role === 'administrator' && <MemberSheet key={value} id={value} onClose={close} />
      case 'code': return me.role === 'administrator' && <CodeSheet key={value} value={value} onClose={close} />
      case 'name': return <NameSheet onClose={close} />
      case 'password': return may.password && <PasswordSheet onClose={close} />
      case 'myself': return me.person_id == null && <MyselfSheet onClose={close} />
      case 'gathering': return me.role === 'administrator' && <GatheringSheet key={value} value={value} onClose={close} />
      default: return null
    }
  }
  const layers = [...over].flatMap(([overlay, value]) => { const drawn = (hasTree || TREELESS_OVER.includes(overlay)) && layer(overlay, value); return drawn ? [{ overlay, drawn }] : [] })
  useEffect(() => { document.title = here ? `${here} – ${BRAND}` : BRAND }, [here])
  const drawn = layers.map(({ overlay, drawn }, i) => <div key={overlay} inert={i < layers.length - 1} className="absolute inset-0 isolate overflow-clip" style={{ zIndex: 40 + i }}>{drawn}</div>)
  return (
    <>
      <div className="flex h-full flex-col" inert={layers.length > 0}>
        <OfflineBar />
        <div className="min-h-0 flex-1">
          <Shell fills={wide ? onDesk(screen) : screen === 'tree'} foot={!hasTree ? [places.home, ...work] : [places.home, places.tree, places.people, ...places.pictures.filter(p => p.to === 'photos' || p.to === 'events')]} waiting={work.some(p => !!p.count)}
            above={bar && <DraftBar />}
            groups={[{ title: t('hub.nav.family'), places: hasTree ? [places.home, places.tree, places.people] : [places.home] }, { title: t('hub.nav.pictures'), places: hasTree ? places.pictures : [] }, { title: t('hub.nav.work'), places: work }].filter(g => g.places.length)}
            me={mine && { href: href('person', mine.id), name, face: <Portrait project={home!.tree} face={mine.face} name={mine} className="size-9!" /> }}
            actions={[{ icon: 'settings', label: t('hub.set.title'), onClick: () => openOver('settings') }, other, { icon: 'power', label: t('hub.leave.title'), onClick: () => openOver('leave') }]}>
            {page()}
          </Shell>
        </div>
      </div>
      {/* Each in the order it was opened; only the last one can be reached. */}
      {wide && onDesk(screen) ? <OverAll open={layers.length > 0}>{drawn}</OverAll> : <>{drawn}<Messages /></>}
    </>
  )
}

/** On a computer a photo or a document is opened over the whole window (components/PhotoViewer.tsx): the sheets and the messages have to lie over that one too. */
function OverAll({ open, children }: { open: boolean; children: ReactNode }) {
  useLayoutEffect(() => {
    if (!open) return
    const below = [...document.querySelectorAll<HTMLElement>('body > .fixed')].filter(el => !el.inert)
    below.forEach(el => { el.inert = true })
    return () => below.forEach(el => { el.inert = false })
  }, [open])
  return createPortal(
    <div data-arrangement="base" data-size="wide" className={`hub-over ${open ? 'over-photo' : ''}`}>{children}<Messages /></div>, document.body)
}
