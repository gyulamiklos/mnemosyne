import type { ReactNode } from 'react'
import { Shell as Frame } from '../../../src/hub/Shell'
import { useFamily, useNameOf, useSession } from '../../model/store'
import { Portrait } from '../../parts/pictures'
import { href, useRoute } from '../../../src/hub/route'
import { useOtherMode } from '../../screens/bits'
import { usePlaces } from '../../screens/Shell'
import { useText } from '../../texts'

/** The rail and the foot of the real hub, with the invented family in them. */
export function Shell({ children }: { children: ReactNode }) {
  const t = useText(), nameOf = useNameOf(), other = useOtherMode()
  const { screen } = useRoute(), { person } = useFamily(), { me, signOut } = useSession()
  const places = usePlaces(), said = <P extends { label: Parameters<typeof t>[0] }>(p: P) => ({ ...p, label: t(p.label) })
  const main = places.main.map(said), work = places.work.map(said), [tree, people, photos, events] = main
  const home = { to: 'home', icon: 'home', label: t('nav.home'), here: screen === 'home' } as const
  const mine = person.get(me ?? 0)
  return (
    <Frame foot={[home, ...main]} waiting={work.some(w => w.count > 0)} fills={screen === 'tree'}
      groups={[{ title: t('nav.family'), places: [home, tree, people] }, { title: t('nav.pictures'), places: [photos, events] }, { title: t('nav.work'), places: work }]}
      me={mine && { href: href('person', mine.id), name: nameOf(mine), face: <Portrait person={mine} className="size-9 shrink-0 rounded-md" /> }}
      actions={[other, { icon: 'power', label: t('nav.signout'), onClick: () => signOut() }]}>
      {children}
    </Frame>
  )
}
