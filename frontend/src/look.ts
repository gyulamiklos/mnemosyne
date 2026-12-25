/**
 * How the app is drawn: a look, which the settings call a style, and apart from it dark or light.
 * Both are attributes of <html>. looks.css has the colours under the two together and the form
 * under the look alone; what it does not name is `base`, dark.
 *
 * index.html sets both before the first paint; `applyLook` does the same when the user changes
 * one. It also switches on the fonts of the look, whose <link>s are in index.html, so that only
 * the fonts in use are downloaded.
 */
export const LOOKS = ['base', 'album', 'branches'] as const
export type Look = typeof LOOKS[number]
export const MODES = ['dark', 'light'] as const
export type Mode = typeof MODES[number]

const LOOK = 'mnemosyne_look', MODE = 'mnemosyne_mode'

/** Also for what the trial stored: its `darkroom` is `base`, and its `today` is gone. */
export function storedLook(): Look {
  const stored = localStorage.getItem(LOOK)
  return LOOKS.find(l => l === stored) ?? 'base'
}

export function storedMode(): Mode {
  const stored = localStorage.getItem(MODE)
  return MODES.find(m => m === stored) ?? 'dark'
}

export function applyLook(look: Look, mode: Mode) {
  localStorage.setItem(LOOK, look)
  localStorage.setItem(MODE, mode)
  document.documentElement.dataset.look = look
  document.documentElement.dataset.mode = mode
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[data-font-for]')) {
    link.disabled = link.dataset.fontFor !== look
  }
}

/** The value of a CSS variable as it is drawn now, for canvas and for pictures that are saved. */
export function token(name: `--${string}`): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}
