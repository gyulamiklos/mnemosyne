/**
 * What the screens may offer. The desktop app can do everything; the hub uses the same components
 * and gives a smaller set from outside (hub/desk/Desk.tsx). A component asks `useAbilities()` and
 * never where it runs.
 */
import { createContext, useContext, type ComponentType } from 'react'
import { useSettings } from './SettingsContext'
import type { Look } from './look'
import type { ImageItem } from './types'

export interface Abilities {
  /** Change people, relations, events, notes and documents. Without it no control for that is drawn. */
  edit: boolean
  /** Mark something as private. */
  privacy: boolean
  /** Faces found by the scan, and the groups they are in. */
  faces: boolean
  /** The files the photos came from: their names, their folders, and what the scan has made of them. */
  files: boolean
  /** Reading scanned documents with a model. */
  reading: boolean
  /** Whether the browser may show such a file. Everything else is only offered for download. */
  shows: (mime: string | null) => boolean
  /** Bring in photos. Null: they come with a scan. */
  addPhotos: (() => void) | null
  /** Drawn in the viewer of a photo in place of its date and of the people on it, where more can be said about them. */
  photo: { Day: ComponentType<{ img: ImageItem }>; Known: ComponentType<{ img: ImageItem }> } | null
  /** Share, export and import. */
  transfer: boolean
  /** What is kept with the project: the pinned person, the names of the families. */
  project: boolean
  /** Null: every style arranges the screen in its own way. Else all have the arrangement of this one. */
  arrangement: Look | null
  /** Whether there is anything to see but the tree itself: photos and events; and notes and documents. */
  sees: { photos: boolean; everything: boolean }
  /** People who are different in the draft that is being worked on. */
  changed: ReadonlySet<number>
  /** Says that something could not be done. */
  report: (message: string) => void
}

const DESKTOP: Abilities = {
  edit: true, privacy: true, faces: true, files: true, reading: true, shows: () => true, addPhotos: null, photo: null, transfer: true, project: true,
  arrangement: null, sees: { photos: true, everything: true }, changed: new Set(), report: message => alert(message),
}

export const AbilitiesContext = createContext<Abilities>(DESKTOP)
export const useAbilities = () => useContext(AbilitiesContext)

/** The style that says where things stand; `look` alone says how they are drawn. */
export function useArrangement(): Look {
  const { look } = useSettings()
  return useAbilities().arrangement ?? look
}
