/** The plain screens. A look replaces the ones it draws itself (looks.ts). */
import type { ReactNode } from 'react'
import { EventPage, Events } from './Events'
import { Home, SearchSheet } from './Home'
import { EditSheet, People, PersonPage } from './Person'
import { Photos, Viewer, WhoSheet } from './Photos'
import { Draft, MessageSheet, ReviewList, ReviewOne } from './Review'
import { Send } from './Send'
import { Settle } from './Settle'
import { MenuSheet, Shell } from './Shell'
import { Invite, SignIn } from './SignIn'
import { TreeScreen } from './Tree'

/** Around every screen of a look, for what they share. */
const Around = ({ children }: { children: ReactNode }): ReactNode => children

export const PLAIN = {
  Around,
  Shell, SignIn, Invite, Home, Tree: TreeScreen, People, PersonPage, Photos, Events, EventPage, Draft, ReviewList, ReviewOne, Settle, Send,
  Viewer, EditSheet, SearchSheet, MessageSheet, WhoSheet, MenuSheet,
}
export type Screens = typeof PLAIN
