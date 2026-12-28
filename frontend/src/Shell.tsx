/**
 * What stands around the tabs, in every look the same: a rail on the left that folds to its icons,
 * a bar with the title, the search and the main action, under it the page and what stands beside it.
 * App.tsx says what there is. A look changes how the parts are drawn (looks.css), not where they are;
 * only what stands beside the page is its own: an open photo in `album`, in `branches` the chosen
 * person on every tab.
 */
import { useMemo, useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react'
import { AboutMenu, QuitButton, SettingsMenu, useAssistantEnabled } from './AppMenus'
import { useSettings, useT } from './SettingsContext'
import { LineKey } from './lineMarks'
import { RAIL_SLIDES, RailButton, RailContext, RailEdge, RailTip, useRailFolded } from './rail'
import { HubButton } from './components/HubTab'
import PersonPanel from './components/PersonPanel'
import { usePersonDirectory } from './components/PersonSelect'
import ProjectSwitcher from './components/ProjectSwitcher'
import UpdateBanner from './components/UpdateBanner'
import { Button, Icon, IconButton, type IconName } from './ui'
import { BesideContext, HeaderSlotsContext } from './ui/PageHeader'
import type { PersonFull } from './types'

export type Tab = 'scan' | 'clusters' | 'images' | 'events' | 'genealogy' | 'documents' | 'connections'
export type Page = Tab | 'hub'

const TABS: { id: Tab; icon: IconName; group: 'photos' | 'family' }[] = [
  { id: 'scan', icon: 'scan', group: 'photos' },
  { id: 'clusters', icon: 'faces', group: 'photos' },
  { id: 'images', icon: 'photo', group: 'photos' },
  { id: 'events', icon: 'calendar', group: 'photos' },
  { id: 'genealogy', icon: 'tree', group: 'family' },
  { id: 'documents', icon: 'document', group: 'family' },
  { id: 'connections', icon: 'network', group: 'family' },
]

interface ShellProps {
  page: Page
  onPage: (page: Page) => void
  onSearch: () => void
  onAssistant: () => void
  assistantOpen: boolean
  onQuit: () => void
  project: ComponentProps<typeof ProjectSwitcher>
  /** The person the work is about, and what can be opened about them (`branches`). */
  personId: number | null
  onPerson: (id: number | null) => void
  onPersonPhotos: (id: number) => void
  onPersonTree: (id: number) => void
  onPersonFaces: (clusterId: number) => void
  onNavToEvent: (eventId: number) => void
  onNavToDocument: (docId: number, editMode?: boolean) => void
  banner: ReactNode
  /** Beside the page, over nothing: the assistant. */
  aside: ReactNode
  /** The page scrolls by itself. */
  ownScroll: boolean
  children: ReactNode
}

export default function Shell(props: ShellProps) {
  const { look } = useSettings()
  const t = useT()
  const [title, setTitle] = useState<HTMLElement | null>(null)
  const [action, setAction] = useState<HTMLElement | null>(null)
  const [beside, setBeside] = useState<HTMLElement | null>(null)
  const slots = useMemo(() => ({ title, action }), [title, action])
  const [folded, setFolded] = useRailFolded()
  const { page, banner, aside, ownScroll, children } = props

  return (
    <div className="h-screen flex flex-col text-ink overflow-hidden bg-page" style={{ '--rail': folded ? '3.625rem' : '13.5rem' } as CSSProperties}>
      {banner}
      <div className="flex-1 min-h-0 flex">
        <Rail {...props} folded={folded} onFold={setFolded} />
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          <div className="ui-bar relative z-30 shrink-0 min-h-14 flex items-center gap-4 px-(--page-pad) py-2">
            <div ref={setTitle} className="flex-auto min-w-0" />
            <SearchButton onClick={props.onSearch} className="ui-search w-64 min-w-40 max-w-[26vw] shrink-[8]" />
            <div ref={setAction} className="empty:hidden" />
            {useAssistantEnabled() && <IconButton icon="sparkle" label={`${t('chat.title')} (Ctrl+J)`} size="md" active={props.assistantOpen} onClick={props.onAssistant} />}
          </div>
          <div className="relative flex-1 min-h-0 flex">
            <main className={`flex-1 min-w-0 min-h-0 ${ownScroll ? 'overflow-hidden' : 'overflow-auto'}`}>
              <HeaderSlotsContext value={slots}><BesideContext value={beside}>{children}</BesideContext></HeaderSlotsContext>
            </main>
            {look === 'album' ? <div ref={setBeside} className="contents" /> : null}
            {look === 'branches' && page !== 'hub' ? <PersonColumn {...props} /> : null}
          </div>
        </div>
        {aside}
      </div>
    </div>
  )
}

/** Opens the search palette, but looks like the field it leads to. */
function SearchButton({ onClick, className = '' }: { onClick: () => void; className?: string }) {
  const t = useT()
  return (
    <button type="button" onClick={onClick} aria-label={`${t('app.search')} (Ctrl+K)`}
      className={`h-control flex items-center gap-2 px-2.5 rounded-lg border border-edge bg-raised text-sm text-soft hover:text-ink transition-colors ${className}`}>
      <Icon name="search" /><span className="flex-1 min-w-0 text-left truncate">{t('app.search')}</span>
      <kbd className="font-sans text-xs">Ctrl K</kbd>
    </button>
  )
}

/** The page takes its new width at once and is laid out once; only the rail itself slides. Every icon stays where it is. */
function Rail({ folded, onFold, ...props }: ShellProps & { folded: boolean; onFold: (folded: boolean) => void }) {
  const t = useT()
  const { page, onPage, project } = props
  return (
    <div className="relative z-50 shrink-0 w-(--rail) h-full">
      <RailContext value={folded}>
        <div id="rail" data-folded={folded || undefined} className={`rail absolute inset-y-0 left-0 w-(--rail) flex flex-col bg-rail ${RAIL_SLIDES}`}>
          <div className="h-14 shrink-0 px-[0.9375rem] flex items-center gap-2.5 overflow-hidden">
            {/* One flat colour of the look: the picture is only the mask. */}
            <span aria-hidden="true" className="shrink-0 w-7 h-7 bg-link mask-[url(/logo-mask.svg)] mask-contain mask-no-repeat mask-center" />
            {!folded && <span className="text-lg font-bold tracking-tight word-mark">Mnemosyne</span>}
          </div>
          <div className="shrink-0 px-2.5 pb-1"><ProjectSwitcher {...project} /></div>
          {/* In a low window the tabs and the services scroll together; the project stays. */}
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2.5 pb-2.5 flex flex-col">
            <nav aria-label={t('shell.nav')} className="grow shrink-0 pb-3">
              {(['photos', 'family'] as const).map(group => (
                <div key={group} role="group" aria-label={t(`shell.${group}`)} className="mt-4">
                  <p aria-hidden="true" className="relative h-5 mb-1 px-2.5 text-xs leading-5 text-soft whitespace-nowrap">
                    {folded ? <span className="absolute inset-x-2 top-1/2 h-px bg-line" /> : t(`shell.${group}`)}
                  </p>
                  {TABS.filter(tab => tab.group === group).map(({ id, icon }) => (
                    <RailButton key={id} data-tab={id} icon={icon} label={t(`tab.${id}`)} active={page === id} onClick={() => onPage(id)} />
                  ))}
                </div>
              ))}
            </nav>
            <UpdateBanner />
            <HubButton active={page === 'hub'} onClick={() => onPage('hub')} />
            <SettingsMenu />
            <AboutMenu />
            <QuitButton onQuit={props.onQuit} />
          </div>
          <RailEdge folded={folded} onFold={onFold} />
          {folded && <RailTip />}
        </div>
      </RailContext>
    </div>
  )
}

/** The chosen person, the same on every tab. With nobody chosen it is the key of the map; over the tree that is a row of its own. */
function PersonColumn(props: ShellProps) {
  const t = useT()
  const { persons, relations } = usePersonDirectory()
  const person = persons.find(p => p.id === props.personId && !p.is_placeholder)
  if (!person) return props.page === 'genealogy' ? null : (
    <aside aria-label={t('shell.chosen')} className="max-[1439px]:hidden shrink-0 w-(--person-column) h-full overflow-y-auto p-5 bg-sheet border-l border-line">
      <LineKey onPerson={props.onPerson} />
    </aside>
  )
  return (
    <aside aria-label={t('shell.chosen')} className="contents"
      onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement).closest('input, textarea, select, .fixed')) props.onPerson(null) }}>
      <PersonPanel key={person.id} person={person} persons={persons} relations={relations}
        onClose={() => props.onPerson(null)} onDeleted={() => props.onPerson(null)} onNavigateTo={props.onPerson}
        onNavToEvent={props.onNavToEvent} onNavToDocument={props.onNavToDocument}
        links={<PersonLinks person={person} {...props} />} />
    </aside>
  )
}

function PersonLinks({ person, page, onPersonTree, onPersonPhotos, onPersonFaces }: ShellProps & { person: PersonFull }) {
  const t = useT()
  return (
    <>
      {page !== 'genealogy' && <Button size="md" icon="tree" onClick={() => onPersonTree(person.id)}>{t('shell.inTree')}</Button>}
      {page !== 'images' && person.face_count > 0 && <Button size="md" icon="photo" onClick={() => onPersonPhotos(person.id)}>{t('shell.photosOf')}</Button>}
      {page !== 'clusters' && person.clusters[0] && <Button size="md" icon="faces" onClick={() => onPersonFaces(person.clusters[0].id)}>{t('shell.facesOf')}</Button>}
    </>
  )
}
