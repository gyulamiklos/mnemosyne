/** The hub in the look Ágak (Branches). The forms, the search, the menu and "who is this" are the plain ones in its tokens. */
import type { Screens } from '../../screens'
import { EventPage, Events } from './Events'
import { Home } from './Home'
import { Around } from './lines'
import { People, PersonPage } from './Person'
import { Photos, Viewer } from './Photos'
import { Draft, ReviewList, ReviewOne } from './Review'
import { Send } from './Send'
import { Settle } from './Settle'
import { Shell } from './Shell'
import { Invite, SignIn } from './SignIn'
import { TreeScreen } from './Tree'

export const BRANCHES: Partial<Screens> = {
  Around, Shell, SignIn, Invite, Home, Tree: TreeScreen, People, PersonPage, Photos, Events, EventPage, Draft, ReviewList, ReviewOne, Settle, Send, Viewer,
}
