import { useCallback, useRef, useState } from 'react'
import type { PersonFull } from '../types'
import { api } from '../api'
import { useSettings, displayPersonName, displayInitials, useT } from '../SettingsContext'
import type { NameOrder } from '../SettingsContext'
import { useBackdropClose } from '../modalBackdrop'
import { useEscape } from '../ui/overlay'

import { onlyChildPath, treeGeometry, type TreeGeometry } from '../treeGeometry'
import { token } from '../look'
import { CASING, ribbons, ringParts, STRAND, type Station, type Strand } from '../lineStrands'
import { LINE_LETTERS, type FamilyLines, type Line } from '../familyLines'
import { useLines } from '../lineMarks'

interface ExportNode { id: number; person: PersonFull; x: number; y: number }
interface ExportEdge {
  key: string
  type: 'spouse' | 'couple-stem' | 'couple-bar' | 'child-drop' | 'child-single'
  x1: number; y1: number; x2: number; y2: number
  couple?: [number, number]
}

type Theme = 'dark' | 'light'
type Scale = 1 | 2

const COLOURS = [
  'bg', 'cardFill', 'cardStroke', 'probandStroke', 'avatarFill', 'avatarText',
  'nameFill', 'dateFill', 'edgeStroke', 'spouseStroke',
] as const

// The picture stands alone, so it gets the values and not the variables: --export-dark-bg and
// so on in index.css. Dark or light is the user's choice here; the look sets the shades.
function pictureColours(theme: Theme) {
  return Object.fromEntries(COLOURS.map(c => [c, token(`--export-${theme}-${c}`)])) as Record<typeof COLOURS[number], string>
}

function xe(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

async function toDataUri(url: string): Promise<string | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise<string>((ok, fail) => {
      const r = new FileReader()
      r.onload = () => ok(r.result as string)
      r.onerror = fail
      r.readAsDataURL(blob)
    })
  } catch { return null }
}

// Cache so we only fetch once per session and font
const _fontStyleCache = new Map<string, string>()

async function loadFontsForExport(font: '--font-sans' | '--font-display'): Promise<string> {
  const family = token(font).split(',')[0].replace(/['"]/g, '').trim()
  const cached = _fontStyleCache.get(family)
  if (cached !== undefined) return cached
  try {
    const css = await fetch(
      `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, '+')}:wght@400;600&display=swap`
    ).then(r => r.text())

    // Replace every url(...) in the CSS with an embedded base64 data URI
    const urlRegex = /url\(['"]?([^'")\s]+)['"]?\)/g
    const matches = [...css.matchAll(urlRegex)]
    const pairs = await Promise.all(
      matches.map(async m => ({ orig: m[0], uri: await toDataUri(m[1]) }))
    )
    let embedded = css
    for (const { orig, uri } of pairs) {
      if (uri) embedded = embedded.split(orig).join(`url(${uri})`)
    }
    _fontStyleCache.set(family, embedded)
    return embedded
  } catch {
    _fontStyleCache.set(family, '')
    return ''
  }
}

/** Two lines at most, broken between words; what does not fit is cut with an ellipsis. */
function nameLines(name: string, perLine = 17): string[] {
  const lines = ['']
  for (const word of name.trim().split(/\s+/)) {
    const last = lines[lines.length - 1]
    if (!last) lines[lines.length - 1] = word
    else if (last.length + 1 + word.length <= perLine) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  if (lines.length > 2) lines[1] += '…'
  return lines.slice(0, 2)
}

const cut = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1)}…` : text

function buildSvg(
  nodes: ExportNode[], edges: ExportEdge[],
  minX: number, minY: number, canvasW: number, canvasH: number,
  probandId: number | null, theme: Theme, uris: Map<number, string>,
  nameOrder: NameOrder,
  fontStyle: string,
  geometry: TreeGeometry,
  map?: { places: Map<number, Station>; streams: Strand[]; of: FamilyLines['of'] },
): string {
  const { NW, NH, face, oval } = geometry
  const C = pictureColours(theme)
  const serif = xe(token('--font-display')).replace(/"/g, "'")
  const font = xe(token('--font-sans')).replace(/"/g, "'")
  const lineFill = (line: Line | null) => token(`--export-${theme}-line-${line === null ? 0 : line + 1}`)
  const out: string[] = []

  out.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${canvasW}" height="${canvasH}" viewBox="0 0 ${canvasW} ${canvasH}">`)
  out.push('<defs>')
  if (fontStyle) out.push(`<style>${fontStyle}</style>`)
  for (const n of nodes) {
    const cx = n.x - minX, cy = n.y - minY
    if (map) {
      out.push(`<clipPath id="av${n.id}"><circle cx="${map.places.get(n.id)!.x}" cy="${cy}" r="${NH / 2 - 9}"/></clipPath>`)
      continue
    }
    if (oval) {
      out.push(`<clipPath id="av${n.id}"><ellipse cx="${cx}" cy="${cy - NH / 2 + face / 2}" rx="${oval / 2}" ry="${face / 2}"/></clipPath>`)
      continue
    }
    const lx = cx - NW / 2, ty = cy - NH / 2
    out.push(`<clipPath id="av${n.id}"><path d="M${lx} ${ty + face}V${ty + 6}q0 -6 6 -6h${NW - 12}q6 0 6 6V${ty + face}z"/></clipPath>`)
    out.push(`<clipPath id="tx${n.id}"><rect x="${lx}" y="${ty}" width="${NW - 4}" height="${NH}"/></clipPath>`)
  }
  out.push('</defs>')

  out.push(`<rect width="${canvasW}" height="${canvasH}" fill="${C.bg}"/>`)

  for (const e of edges) {
    if (map) {
      const [a, b] = (e.couple ?? []).map(id => map.places.get(id)!)
      if (a && b) out.push(`<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${C.edgeStroke}" stroke-width="3"/>`)
    } else if (e.type === 'spouse' && oval) {
      out.push(`<path d="M${e.x1} ${e.y1 - 2}H${e.x2}M${e.x1} ${e.y1 + 2}H${e.x2}" stroke="${C.edgeStroke}" stroke-width="1.25"/>`)
    } else if (e.type === 'spouse') {
      out.push(`<line x1="${e.x1}" y1="${e.y1}" x2="${e.x2}" y2="${e.y2}" stroke="${C.spouseStroke}" stroke-width="2" stroke-dasharray="5 3" opacity="0.65"/>`)
    } else if (e.type === 'child-single') {
      out.push(`<path d="${onlyChildPath(e, geometry)}" stroke="${C.edgeStroke}" stroke-width="1.5" fill="none"/>`)
    } else {
      out.push(`<line x1="${e.x1}" y1="${e.y1}" x2="${e.x2}" y2="${e.y2}" stroke="${C.edgeStroke}" stroke-width="1.5"/>`)
    }
  }

  for (const ribbon of ribbons(map?.streams ?? [])) {
    if (ribbon[0].over) for (const s of ribbon) out.push(`<path d="${s.d}" stroke="${C.bg}" stroke-width="${CASING}" fill="none"/>`)
    for (const s of ribbon) out.push(`<path d="${s.d}" stroke="${lineFill(s.line)}" stroke-width="${s.line === null ? 4 : STRAND}" fill="none"/>`)
  }

  for (const n of nodes) {
    const cx = n.x - minX, cy = n.y - minY
    const lx = cx - NW / 2, ty = cy - NH / 2
    const proband = n.id === probandId
    const p = n.person
    const initials = displayInitials(p)
    const span = p.birth_year ? (p.death_year ? `${p.birth_year}–${p.death_year}` : `* ${p.birth_year}`) : null
    const uri = uris.get(n.id)

    if (map) {
      const { x: px, label } = map.places.get(n.id)!, r = NH / 2, own = map.of.get(n.id) ?? []
      out.push(`<g font-family="${font}"><circle cx="${px}" cy="${cy}" r="${r}" fill="${C.bg}"/>`)
      if (proband) out.push(`<circle cx="${px}" cy="${cy}" r="${r + 4}" fill="none" stroke="${C.probandStroke}" stroke-width="3"/>`)
      if (own.length) for (const part of ringParts(own, px, cy, r - 3)) out.push(`<path d="${part.d}" stroke="${lineFill(part.line)}" stroke-width="6" fill="none"/>`)
      else out.push(`<circle cx="${px}" cy="${cy}" r="${r - 1}" fill="none" stroke="${lineFill(null)}" stroke-width="1.5"/>`)
      if (uri) out.push(`<image href="${uri}" x="${px - r}" y="${cy - r}" width="${NH}" height="${NH}" clip-path="url(#av${n.id})" preserveAspectRatio="xMidYMid slice"/>`)
      else {
        out.push(`<circle cx="${px}" cy="${cy}" r="${r - 9}" fill="${C.avatarFill}"/>`)
        out.push(`<text x="${px}" y="${cy + 9}" text-anchor="middle" fill="${C.avatarText}" font-size="26">${xe(initials)}</text>`)
      }
      const at = label === 'left' ? px - r - 10 : px + r + 10, anchor = label === 'left' ? 'end' : 'start'
      const names = nameLines(displayPersonName(p, nameOrder), 14)
      let y = cy - names.length * 9 + 5
      for (const line of names) { out.push(`<text x="${at}" y="${y}" text-anchor="${anchor}" fill="${C.nameFill}" font-size="16" font-weight="600">${xe(cut(line, 15))}</text>`); y += 18 }
      const letters = own.map(l => `<tspan fill="${lineFill(l)}" font-weight="600">${LINE_LETTERS[l]}</tspan>`).join('')
      out.push(`<text x="${at}" y="${y}" text-anchor="${anchor}" fill="${C.dateFill}" font-size="14">${xe(span ?? '')} ${letters}</text></g>`)
      continue
    }

    if (oval) {
      const oy = ty + face / 2
      out.push(`<g><ellipse cx="${cx}" cy="${oy}" rx="${oval / 2 + 5}" ry="${face / 2 + 5}" fill="${C.cardFill}" stroke="${proband ? C.probandStroke : C.cardStroke}" stroke-width="${proband ? 3 : 1}"/>`)
      if (uri) out.push(`<image href="${uri}" x="${cx - oval / 2}" y="${ty}" width="${oval}" height="${face}" clip-path="url(#av${n.id})" preserveAspectRatio="xMidYMid slice"/>`)
      else {
        out.push(`<ellipse cx="${cx}" cy="${oy}" rx="${oval / 2}" ry="${face / 2}" fill="${C.avatarFill}"/>`)
        out.push(`<text x="${cx}" y="${oy + 13}" text-anchor="middle" fill="${C.avatarText}" font-size="38" font-family="${serif}">${xe(initials)}</text>`)
      }
      let y = ty + face + 25
      for (const line of nameLines(displayPersonName(p, nameOrder), 21)) {
        out.push(`<text x="${cx}" y="${y}" text-anchor="middle" fill="${C.nameFill}" font-size="17" font-weight="600" font-family="${serif}">${xe(cut(line, 23))}</text>`); y += 20
      }
      if (p.nickname) { out.push(`<text x="${cx}" y="${y}" text-anchor="middle" fill="${C.dateFill}" font-size="14" font-family="${font}">„${xe(cut(p.nickname, 26))}”</text>`); y += 18 }
      if (span) out.push(`<text x="${cx}" y="${y}" text-anchor="middle" fill="${C.dateFill}" font-size="14" font-family="${font}">${xe(span)}</text>`)
      out.push('</g>')
      continue
    }

    out.push(`<g><rect x="${lx}" y="${ty}" width="${NW}" height="${NH}" rx="6" fill="${C.cardFill}"/>`)
    if (uri) out.push(`<image href="${uri}" x="${lx}" y="${ty}" width="${NW}" height="${face}" clip-path="url(#av${n.id})" preserveAspectRatio="xMidYMid slice"/>`)
    else {
      out.push(`<rect x="${lx}" y="${ty}" width="${NW}" height="${face}" clip-path="url(#av${n.id})" fill="${C.avatarFill}"/>`)
      out.push(`<text x="${cx}" y="${ty + face / 2 + 15}" text-anchor="middle" fill="${C.avatarText}" font-size="44" font-family="${font}">${xe(initials)}</text>`)
    }
    out.push(`<g clip-path="url(#tx${n.id})" font-family="${font}">`)
    let y = ty + face + 21
    for (const line of nameLines(displayPersonName(p, nameOrder))) {
      out.push(`<text x="${lx + 8}" y="${y}" fill="${C.nameFill}" font-size="16" font-weight="600">${xe(line)}</text>`); y += 19
    }
    if (p.nickname) { out.push(`<text x="${lx + 8}" y="${y}" fill="${C.dateFill}" font-size="14">„${xe(p.nickname)}”</text>`); y += 18 }
    if (span) out.push(`<text x="${lx + 8}" y="${y}" fill="${C.dateFill}" font-size="14">${xe(span)}</text>`)
    out.push('</g>')
    if (proband) out.push(`<rect x="${lx - 2}" y="${ty - 2}" width="${NW + 4}" height="${NH + 4}" rx="8" fill="none" stroke="${C.probandStroke}" stroke-width="3"/>`)
    out.push('</g>')
  }

  out.push('</svg>')
  return out.join('\n')
}

/** Whether the last pixel of a canvas was drawn. One larger than the browser allows stays empty, without an error.
 *  A tree half a pixel wide more than its canvas covers that pixel only partly, so any colour counts. */
const reached = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
  try { return ctx.getImageData(w - 1, h - 1, 1, 1).data[3] > 0 } catch { return false }
}

/** Asks the browser itself: the limits differ, and none of them says its own. */
function canDraw(w: number, h: number): boolean {
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx?.fillRect(w - 1, h - 1, 1, 1)
  const ok = !!ctx && reached(ctx, w, h)
  canvas.width = canvas.height = 0      // gives the memory back at once
  return ok
}

/** Nothing when the browser cannot make a picture of this size. */
async function svgToPng(svgStr: string, w: number, h: number, scale: number): Promise<Blob | null> {
  const blob = new Blob([svgStr], { type: 'image/svg+xml' })
  const url = URL.createObjectURL(blob)
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(w * scale)
      canvas.height = Math.round(h * scale)
      const ctx = canvas.getContext('2d')!
      ctx.scale(scale, scale)
      ctx.drawImage(img, 0, 0)
      // The background of the picture covers every corner.
      if (!reached(ctx, canvas.width, canvas.height)) { URL.revokeObjectURL(url); resolve(null); return }
      canvas.toBlob(b => {
        URL.revokeObjectURL(url)
        resolve(b)
      }, 'image/png')
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('SVG render failed')) }
    img.src = url
  })
}

interface Props {
  nodes: ExportNode[]
  edges: ExportEdge[]
  minX: number; minY: number
  canvasW: number; canvasH: number
  probandId: number | null
  /** Only where the tree is drawn with the four lines. */
  places?: Map<number, Station>
  streams?: Strand[]
  /** Private people of the tree are not in `nodes`, or are a question mark there. */
  leftOut: boolean
  onClose: () => void
}

export default function TreeExportModal({ nodes, edges, minX, minY, canvasW, canvasH, probandId, places, streams, leftOut, onClose }: Props) {
  const lines = useLines()
  const { nameOrder, look } = useSettings()
  const geometry = treeGeometry(look)
  const t = useT()
  const backdrop = useBackdropClose(onClose)
  const panel = useRef<HTMLDivElement>(null)
  useEscape(panel, onClose)
  const [scale,  setScale]  = useState<Scale>(2)
  const [theme,  setTheme]  = useState<Theme>('dark')
  const [photos, setPhotos] = useState(true)
  const [busy,   setBusy]   = useState(false)
  const [err,    setErr]    = useState<string | null>(null)

  const outW = Math.round(canvasW * scale)
  const outH = Math.round(canvasH * scale)

  const run = useCallback(async () => {
    setBusy(true); setErr(null)
    const tooLarge = () => setErr(t(scale === 2 && canDraw(Math.round(canvasW), Math.round(canvasH)) ? 'treeExport.tooLargeAt2x' : 'treeExport.tooLarge'))
    try {
      if (!canDraw(outW, outH)) return tooLarge()
      const [fontStyle, uris] = await Promise.all([
        // The names of the ovals are in the serif of the look.
        Promise.all((geometry.oval ? ['--font-sans', '--font-display'] as const : ['--font-sans'] as const).map(loadFontsForExport)).then(css => css.join('\n')),
        (async () => {
          const m = new Map<number, string>()
          if (photos) {
            await Promise.all(nodes.map(async n => {
              if (!n.person.thumbnail_face_id) return
              const uri = await toDataUri(api.faceThumbnailUrl(n.person.thumbnail_face_id, 320))
              if (uri) m.set(n.id, uri)
            }))
          }
          return m
        })(),
      ])
      const svg = buildSvg(nodes, edges, minX, minY, canvasW, canvasH, probandId, theme, uris, nameOrder, fontStyle, geometry,
        places && streams && { places, streams, of: lines?.of ?? new Map() })
      const png = await svgToPng(svg, canvasW, canvasH, scale)
      if (!png) return tooLarge()
      const url = URL.createObjectURL(png)
      const a = document.createElement('a')
      a.href = url; a.download = `family-tree-${theme}.png`; a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Export failed')
    } finally {
      setBusy(false)
    }
  }, [nodes, edges, minX, minY, canvasW, canvasH, probandId, theme, scale, photos, nameOrder, geometry, places, streams, lines, outW, outH, t])

  return (
    <div
      className="fixed inset-0 z-[500] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      {...backdrop}
    >
      <div ref={panel}
        className="bg-zinc-900 border border-zinc-700/80 rounded-2xl shadow-2xl overflow-hidden"
        style={{ width: 400, maxWidth: '92vw' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-zinc-800">
          <div>
            <p className="text-xs text-zinc-500 uppercase tracking-widest font-semibold mb-1">{t('treeExport.family')}</p>
            <h2 className="text-sm font-semibold text-zinc-100">{t('treeExport.heading')}</h2>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 flex items-center justify-center text-zinc-400 hover:text-ink-strong transition-colors shrink-0">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" d="M6 6l12 12M6 18L18 6"/>
            </svg>
          </button>
        </div>

        <div className="px-5 py-5 space-y-5">
          {/* Resolution */}
          <div>
            <p className="text-xs text-zinc-500 uppercase tracking-wider font-semibold mb-2.5">{t('treeExport.resolution')}</p>
            <div className="flex gap-2">
              {([1, 2] as Scale[]).map(s => (
                <button key={s} onClick={() => { setScale(s); setErr(null) }}
                  className={[
                    'flex-1 py-2 rounded-lg border text-xs font-medium transition-colors',
                    scale === s
                      ? 'bg-violet-600/20 border-violet-500/60 text-violet-300'
                      : 'bg-zinc-800/50 border-zinc-700 text-zinc-400 hover:border-zinc-600 hover:text-zinc-300',
                  ].join(' ')}>
                  {s === 1 ? t('treeExport.res1x') : t('treeExport.res2x')}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-zinc-600 tabular-nums">{outW.toLocaleString()} × {outH.toLocaleString()} px</p>
          </div>

          {/* Background */}
          <div>
            <p className="text-xs text-zinc-500 uppercase tracking-wider font-semibold mb-2.5">{t('treeExport.background')}</p>
            <div className="flex gap-2">
              {(['dark', 'light'] as Theme[]).map(thm => (
                <button key={thm} onClick={() => setTheme(thm)}
                  className={[
                    'flex-1 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-2',
                    theme === thm
                      ? 'bg-violet-600/20 border-violet-500/60 text-violet-300'
                      : 'bg-zinc-800/50 border-zinc-700 text-zinc-400 hover:border-zinc-600 hover:text-zinc-300',
                  ].join(' ')}>
                  <span className={`w-3 h-3 rounded-sm border shrink-0 ${thm === 'dark' ? 'bg-(--export-dark-bg) border-zinc-600' : 'bg-white border-zinc-300'}`}/>
                  {thm === 'dark' ? t('treeExport.dark') : t('treeExport.light')}
                </button>
              ))}
            </div>
          </div>

          {/* Photos toggle */}
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-zinc-300">{t('treeExport.includeFaces')}</p>
              <p className="text-xs text-zinc-600 mt-0.5">{t('treeExport.includeFacesDesc')}</p>
            </div>
            <button onClick={() => setPhotos(v => !v)}
              className={['relative w-9 h-5 rounded-full transition-colors shrink-0', photos ? 'bg-violet-600' : 'bg-zinc-700'].join(' ')}>
              <span className={['absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform', photos ? 'translate-x-4' : ''].join(' ')}/>
            </button>
          </div>

          {leftOut && <p className="text-xs text-zinc-400">{t('treeExport.privateLeftOut')}</p>}

          {err && (
            <p className="text-xs text-red-400 bg-red-950/50 border border-red-900/50 rounded-lg px-3 py-2">{err}</p>
          )}
        </div>

        <div className="px-5 pb-5">
          <button onClick={run} disabled={busy || !nodes.length}
            className="w-full h-10 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2">
            {busy ? (
              <>
                <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"/>
                </svg>
                {t('treeExport.generating')}
              </>
            ) : (
              <>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/>
                </svg>
                {t('treeExport.download')}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
