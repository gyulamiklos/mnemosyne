/**
 * What each look draws itself. Everything else is the plain screen in its tokens, so a look can be
 * made one screen at a time: put it into `looks/<name>/` and name it here.
 */
import type { Look } from '../src/look'
import { ALBUM } from './looks/album'
import { BASE } from './looks/base'
import { BRANCHES } from './looks/branches'
import { PLAIN, type Screens } from './screens'

const OWN: Record<Look, Partial<Screens>> = { base: BASE, album: ALBUM, branches: BRANCHES }

export const screensOf = (look: Look): Screens => ({ ...PLAIN, ...OWN[look] })
