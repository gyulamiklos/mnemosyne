import { Fragment, useState, useEffect, useLayoutEffect, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import ScanTab from './components/ScanTab'
import ClustersTab from './components/ClustersTab'
import ConnectionsTab from './components/ConnectionsTab'
import ImagesTab from './components/ImagesTab'
import FamilyTreeTab from './components/FamilyTreeTab'
import EventsTab from './components/EventsTab'
import DocumentsTab from './components/DocumentsTab'
import SearchPalette from './components/SearchPalette'
import DocumentViewer from './components/DocumentViewer'
import AssistantPanel from './components/AssistantPanel'
import HubTab from './components/HubTab'
import { api, setOpenProject } from './api'
import { RootsBanner } from './components/LibraryRoots'
import type { PersonDocument } from './types'
import { useAssistantEnabled } from './AppMenus'
import Shell, { type Page } from './Shell'
import { LinesProvider } from './lineMarks'
import { SettingsProvider, useSettings, useT } from './SettingsContext'
import { Button, IconButton, Toast, ToastStack } from './ui'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 5_000 } },
})

/**
 * Ids start from 1 in every project, so nothing on the page may outlive the project it came from.
 * When another one opens, here or in a second window, its name goes into the address of every file
 * (`setOpenProject`), all data is forgotten rather than refreshed, and AppInner starts its pages again.
 */
function ProjectScope({ children }: { children: (project: string) => ReactNode }) {
  const { data: projects, isError } = useQuery({ queryKey: ['projects'], queryFn: api.project.list, staleTime: 10_000 })
  const active = projects?.find(p => p.is_active)?.id
  const [project, setProject] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (!active || active === project) return
    setOpenProject(active)
    if (project !== null) queryClient.resetQueries({ predicate: q => q.queryKey[0] !== 'projects' })
    setProject(active)
  }, [active, project])
  return project !== null || isError ? children(project ?? '') : null
}

function AppInner({ project }: { project: string }) {
  const [tab, setTab] = useState<Page>('scan')
  const [imageNavFilter, setImageNavFilter] = useState<{ personIds: number[]; status?: 'missing'; key: number } | null>(null)
  const [imageOpenTarget, setImageOpenTarget] = useState<{ imageId: number; personIds: number[]; key: number } | null>(null)
  const [clusterNavTarget, setClusterNavTarget] = useState<{ clusterId: number; key: number } | null>(null)
  const [genealogyNavTarget, setGenealogyNavTarget] = useState<{ personId: number; key: number } | null>(null)
  const [eventNavTarget, setEventNavTarget] = useState<{ eventId: number; key: number } | null>(null)
  const [documentsNavTarget, setDocumentsNavTarget] = useState<{ docId: number; editMode?: boolean; key: number } | null>(null)
  const [exportBusy, setExportBusy] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportCancel, setExportCancel] = useState<(() => void) | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [viewingDoc, setViewingDoc] = useState<PersonDocument | null>(null)
  const [stopped, setStopped] = useState(false)
  /** The person the work is about; the look `branches` keeps them beside every tab. */
  const [personId, setPersonId] = useState<number | null>(null)
  const { look } = useSettings()
  const t = useT()

  // The ids kept here are those of the last project. The pages have `project` as their key.
  const [idsOf, setIdsOf] = useState(project)
  if (idsOf !== project) {
    setIdsOf(project)
    setImageNavFilter(null); setImageOpenTarget(null); setClusterNavTarget(null); setGenealogyNavTarget(null)
    setEventNavTarget(null); setDocumentsNavTarget(null)
    setPersonId(null); setViewingDoc(null); setSearchOpen(false)
  }

  const aiEnabled = useAssistantEnabled()

  // Turning it off closes the panel too — otherwise the feature stays on screen
  // after being disabled.
  useEffect(() => {
    if (!aiEnabled) setAssistantOpen(false)
  }, [aiEnabled])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setSearchOpen(o => !o)
      }
      // Ctrl/Cmd+J toggles the assistant — K is already the search palette.
      // Disabled means disabled: the shortcut goes away with the widget.
      if ((e.metaKey || e.ctrlKey) && e.key === 'j' && aiEnabled) {
        e.preventDefault()
        setAssistantOpen(o => !o)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [aiEnabled])

  function navToImages(personIds: number[]) {
    setTab('images')
    setImageNavFilter({ personIds, key: Date.now() })
  }

  function navToMissingImages() {
    setTab('images')
    setImageNavFilter({ personIds: [], status: 'missing', key: Date.now() })
  }

  function navToImage(imageId: number, personIds: number[]) {
    setTab('images')
    setImageOpenTarget({ imageId, personIds, key: Date.now() })
  }

  function navToCluster(clusterId: number) {
    setTab('clusters')
    setClusterNavTarget({ clusterId, key: Date.now() })
  }

  function navToGenealogy(personId: number) {
    if (look === 'branches') setPersonId(personId)
    setTab('genealogy')
    setGenealogyNavTarget({ personId, key: Date.now() })
  }

  function navToEvent(eventId: number) {
    setTab('events')
    setEventNavTarget({ eventId, key: Date.now() })
  }

  function navToDocument(docId: number, editMode = false) {
    setTab('documents')
    setDocumentsNavTarget({ docId, editMode, key: Date.now() })
  }

  /** Choosing somebody carries over (`branches`): the tree stands around them, and Photos shows theirs. */
  function choosePerson(id: number | null) {
    setPersonId(id)
    if (tab === 'images') navToImages(id === null ? [] : [id])
  }

  function openPage(page: Page) {
    if (look === 'branches' && page === 'images' && tab !== 'images') navToImages(personId === null ? [] : [personId])
    else setTab(page)
  }

  function onExportStart(cancelFn: () => void) {
    setExportBusy(true)
    setExportError(null)
    setExportCancel(() => cancelFn)
  }

  function onExportEnd(err?: string) {
    setExportBusy(false)
    setExportCancel(null)
    if (err) setExportError(err)
  }

  // Closing the app window stops the app, but closing a browser tab does not, so
  // it also stops from here. A running scan is the one thing worth a warning.
  async function quitApp() {
    let scanning = false
    try { scanning = (await api.scan.status()).running } catch { /* asking is best effort */ }
    if (!confirm(scanning ? t('app.quitConfirmScan') : t('app.quitConfirm'))) return
    try {
      await api.app.quit()
      setStopped(true)
    } catch (e) {
      alert(t('app.quitFailed', { e: String(e) }))
    }
  }

  if (stopped) {
    return (
      <div className="h-screen flex items-center justify-center text-zinc-100 bg-page">
        <div className="text-center max-w-sm px-6">
          <p className="text-lg font-semibold mb-2">{t('app.stoppedTitle')}</p>
          <p className="text-sm text-zinc-400">{t('app.stoppedBody')}</p>
        </div>
      </div>
    )
  }

  return (
    <LinesProvider personId={personId} onPerson={choosePerson}>
      <Shell
        page={tab}
        onPage={openPage}
        onSearch={() => setSearchOpen(true)}
        onAssistant={() => setAssistantOpen(o => !o)}
        assistantOpen={assistantOpen}
        onQuit={quitApp}
        project={{ onExportStart, onExportEnd, onShowMissingImages: navToMissingImages }}
        personId={personId}
        onPerson={choosePerson}
        onPersonPhotos={id => navToImages([id])}
        onPersonTree={navToGenealogy}
        onPersonFaces={navToCluster}
        onNavToEvent={navToEvent}
        onNavToDocument={navToDocument}
        banner={<RootsBanner />}
        ownScroll={tab === 'genealogy' || tab === 'documents' || tab === 'connections'}
        aside={aiEnabled && assistantOpen && (
          <AssistantPanel
            key={project}
            onClose={() => setAssistantOpen(false)}
            onNavToPerson={navToGenealogy}
            onNavToImage={id => navToImage(id, [])}
            onNavToImages={navToImages}
            onNavToDocument={id => navToDocument(id)}
          />
        )}
      >
        <Fragment key={project}>
          {tab === 'genealogy' ? (
            <FamilyTreeTab onExportStart={onExportStart} onExportEnd={onExportEnd} navTarget={genealogyNavTarget} onNavConsumed={() => setGenealogyNavTarget(null)} onNavToEvent={navToEvent} onNavToDocument={navToDocument} personId={personId} onPerson={look === 'branches' ? setPersonId : undefined} />
          ) : tab === 'events' ? (
            <EventsTab navTarget={eventNavTarget} onNavConsumed={() => setEventNavTarget(null)} onNavToCluster={navToCluster} onNavToGenealogy={navToGenealogy} onExportStart={onExportStart} onExportEnd={onExportEnd} />
          ) : tab === 'hub' ? (
            <HubTab />
          ) : tab === 'documents' ? (
            <DocumentsTab onNavToGenealogy={navToGenealogy} navTarget={documentsNavTarget} onNavConsumed={() => setDocumentsNavTarget(null)} />
          ) : (
            <div className={tab === 'connections' ? 'h-full px-4 py-4' : 'ui-page'}>
              {tab === 'scan'        ? <ScanTab /> :
               tab === 'clusters'   ? <ClustersTab navTarget={clusterNavTarget} onNavToCluster={navToCluster} onNavToImage={navToImage} onNavConsumed={() => setClusterNavTarget(null)} onNavToGenealogy={navToGenealogy} onExportStart={onExportStart} onExportEnd={onExportEnd} /> :
               tab === 'images'     ? <ImagesTab navFilter={imageNavFilter} openImageTarget={imageOpenTarget} onImageTargetConsumed={() => setImageOpenTarget(null)} onNavToCluster={navToCluster} onNavToEvent={navToEvent} onExportStart={onExportStart} onExportEnd={onExportEnd} /> :
               <ConnectionsTab onEdgeClick={navToImages} onNodeClick={navToCluster} />}
            </div>
          )}
        </Fragment>
      </Shell>

      {/* Global export progress, persists across tab switches */}
      <ToastStack>
        {exportBusy && (
          <Toast busy action={<IconButton icon="close" label={t('common.cancel')} onClick={() => exportCancel?.()} />}>
            {t('app.buildingZip')}
          </Toast>
        )}
        {exportError && (
          <Toast tone="danger" action={<Button variant="quiet" onClick={() => setExportError(null)}>{t('app.dismiss')}</Button>}>
            {t('app.exportFailed')} {exportError}
          </Toast>
        )}
      </ToastStack>
      <SearchPalette
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onNavToGenealogy={navToGenealogy}
        onNavToEvent={navToEvent}
        onViewDocument={doc => setViewingDoc(doc)}
      />

      {viewingDoc && (
        <DocumentViewer
          doc={viewingDoc}
          onClose={() => setViewingDoc(null)}
          onNavToPerson={id => { setViewingDoc(null); navToGenealogy(id) }}
        />
      )}
    </LinesProvider>
  )
}

// QueryClientProvider must sit *above* AppInner, not inside its return value:
// AppInner itself calls useQuery/useQueryClient, and a provider it renders is
// not in scope for its own hooks.
export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SettingsProvider>
        <ProjectScope>{project => <AppInner project={project} />}</ProjectScope>
      </SettingsProvider>
    </QueryClientProvider>
  )
}
