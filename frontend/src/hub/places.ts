/** Where one can go, for the rail, the foot and the menu, by what the role may do. */
import { useT } from '../SettingsContext'
import type { IconName } from '../ui'
import { useHasTree, useMay, useMe, useWork } from './data'
import { useRoute, type Screen } from './route'
import type { Place } from './Shell'

export function usePlaces() {
  const t = useT(), { role, hidden = [] } = useMe(), may = useMay(), hasTree = useHasTree(), { own, toReview, newcomers, upload } = useWork(), { screen } = useRoute()
  const inside: Partial<Record<Screen, Screen>> = { person: 'people', event: 'events', history: 'review' }
  const place = (to: Screen, icon: IconName, label: string, count = 0): Place => ({ to, icon, count, label: t(label), here: (inside[screen] ?? screen) === to })
  const documents = place('documents', 'document', 'hub.documents'), connections = place('connections', 'network', 'tab.connections')
  const photos = place('photos', 'photo', 'hub.nav.photos'), events = place('events', 'calendar', 'hub.events')
  return {
    home: place('home', 'home', 'hub.home'),
    tree: place('tree', 'tree', 'hub.nav.tree'), people: place('people', 'people', 'hub.openPeople'),
    photos, events, documents, connections,
    /** Those of the four that the reader may see at all. */
    pictures: [...(may.seesPhotos ? [photos, events] : []), ...(may.seesAll ? [documents] : []), ...(may.seesPhotos ? [connections] : [])].filter(p => !hidden.some(h => h === p.to)),
    /** Without a tree there is one thing to do, and only an administrator can. */
    work: !hasTree ? role === 'administrator' ? [place('settle', 'merge', 'hub.nav.sync')] : [] : [
      ...(role === 'administrator' ? [place('review', 'check', 'hub.nav.review', toReview), place('members', 'faces', 'hub.members.title', newcomers)] : []),
      ...(role === 'editor' || own ? [place('draft', 'edit', 'hub.nav.draft', own?.count)] : []),
      // Something to settle counts one at least, also when every question has its answer.
      ...(may.edit ? [place('settle', 'merge', 'hub.nav.sync', upload ? Math.max(upload.open, 1) : 0)] : []),
      ...(may.send ? [place('send', 'share', 'hub.nav.send')] : []),
    ],
  }
}
