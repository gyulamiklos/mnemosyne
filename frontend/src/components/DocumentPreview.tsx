/**
 * What a document looks like: small in a list, loaded when it comes in sight, and large when it is
 * open. The server says what there is to show (`backend/doc_preview.py`); without anything the icon
 * of its type stands there. Only in the app: the hub does not answer these addresses.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { useT } from '../SettingsContext'
import { plainMarkdown, renderMarkdown } from '../markdown'
import { Skeleton } from '../ui'
import type { DocumentLook } from '../types'

export function fileIcon(mime: string | null, isText = false) {
  if (isText) return (
    <svg className="w-5 h-5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 7.5h1.5m-1.5 3h1.5m-7.5 3h7.5m-7.5 3h7.5m3-9h3.375c.621 0 1.125.504 1.125 1.125V18a2.25 2.25 0 01-2.25 2.25M16.5 7.5V18a2.25 2.25 0 002.25 2.25M16.5 7.5V4.875c0-.621-.504-1.125-1.125-1.125H4.125C3.504 3.75 3 4.254 3 4.875V18a2.25 2.25 0 002.25 2.25h13.5M6 7.5h3v3H6v-3z"/>
    </svg>
  )
  if (mime?.startsWith('image/')) return (
    <svg className="w-5 h-5 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909M3 8.25V18a2.25 2.25 0 002.25 2.25h13.5A2.25 2.25 0 0021 18V8.25"/>
    </svg>
  )
  if (mime === 'application/pdf') return (
    <svg className="w-5 h-5 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"/>
    </svg>
  )
  if (mime?.startsWith('audio/')) return (
    <svg className="w-5 h-5 text-violet-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 9l10.5-3m0 6.553v3.75a2.25 2.25 0 01-1.632 2.163l-1.32.377a1.803 1.803 0 11-.99-3.467l2.31-.66a2.25 2.25 0 001.632-2.163zm0 0V2.25L9 5.25v10.303m0 0v3.75a2.25 2.25 0 01-1.632 2.163l-1.32.377a1.803 1.803 0 01-.99-3.467l2.31-.66A2.25 2.25 0 009 15.553z"/>
    </svg>
  )
  if (mime?.startsWith('video/')) return (
    <svg className="w-5 h-5 text-sky-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5l4.72-2.36a.75.75 0 011.03.671v10.378a.75.75 0 01-1.03.671L15.75 17.5M4.5 6.75h9a1.5 1.5 0 011.5 1.5v9a1.5 1.5 0 01-1.5 1.5h-9a1.5 1.5 0 01-1.5-1.5v-9a1.5 1.5 0 011.5-1.5z"/>
    </svg>
  )
  return (
    <svg className="w-5 h-5 text-zinc-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"/>
    </svg>
  )
}

/** Under the key of the documents, so what makes them be read again does the same with this. */
export const useDocumentLook = (id: number, enabled = true) =>
  useQuery({ queryKey: ['docs-all', 'look', id], queryFn: () => api.documents.look(id), enabled, retry: false })

/** True from the first time it comes near the visible part. */
function useSeen<E extends HTMLElement>() {
  const ref = useRef<E>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (seen || !ref.current) return
    const watch = new IntersectionObserver(all => { if (all.some(e => e.isIntersecting)) setSeen(true) }, { rootMargin: '300px' })
    watch.observe(ref.current)
    return () => watch.disconnect()
  }, [seen])
  return { ref, seen }
}

/** Which picture could not be drawn after all. Another version of the file is tried anew. */
function useBroken(look: DocumentLook | undefined) {
  const [broken, setBroken] = useState<string | null>(null)
  return { broken: !!look && broken === look.version, onError: () => setBroken(look?.version ?? null) }
}

/** The size comes with `className`: it stays the same whatever is in it, so that a list does not jump. */
export function DocumentThumb({ id, className }: { id: number; className: string }) {
  const { ref, seen } = useSeen<HTMLSpanElement>()
  const { data: look, error } = useDocumentLook(id, seen)
  const { broken, onError } = useBroken(look)
  return (
    <span ref={ref} aria-hidden className={`flex shrink-0 items-center justify-center overflow-hidden border border-line bg-raised ${className}`}>
      {look?.look === 'picture' && !broken
        ? <img src={api.documents.lookUrl(id, look.version)} alt="" onError={onError} className="h-full w-full object-contain" />
        : (look || error) && <span className="flex h-2/5 w-2/5 items-center justify-center [&>svg]:h-full [&>svg]:w-full">{fileIcon(look?.mime_type ?? null, look?.is_text)}</span>}
    </span>
  )
}

/** How many pages and files it has, in words. */
export function useDocumentSize() {
  const t = useT()
  return (look: DocumentLook | undefined): string[] => [
    look?.pages ? t(look.pages === 1 ? 'docs.onePage' : 'docs.pages', { n: look.pages }) : '',
    look && look.files > 1 ? t('docs.files', { n: look.files }) : '',
  ].filter(Boolean)
}

/** The first lines without their markup, also without the lines of a table. */
export const firstLines = (look: DocumentLook | undefined) =>
  look?.text ? look.is_text ? plainMarkdown(look.text.replace(/^[ |:-]+$/gm, '').replace(/ *\| */g, ' ')) : look.text : ''

/** One document as large as there is room. */
export function DocumentLarge({ id, title }: { id: number; title: string }) {
  const t = useT()
  const { data: look, error } = useDocumentLook(id)
  const { broken, onError } = useBroken(look)
  const html = useMemo(() => look?.text && look.is_text ? renderMarkdown(look.text, []) : '', [look])
  if (!look && !error) return <Skeleton className="h-full w-full max-w-xl" />
  if (look?.look === 'picture' && !broken)
    return <img src={api.documents.lookUrl(id, look.version, true)} alt={title} onError={onError} className="max-h-full max-w-full border border-line object-contain" />
  if (look?.look === 'text') return (
    <div tabIndex={0} role="region" aria-label={title} className="h-full w-full max-w-2xl overflow-y-auto rounded-lg border border-line bg-sheet px-6 py-5 text-ink focus-visible:outline-2 focus-visible:outline-focus"
      // A person or a source named in it leads nowhere from here.
      onClick={e => { if ((e.target as Element).closest('a[href^="#"]')) e.preventDefault() }}>
      {look.is_text ? <div className="note-content text-base leading-relaxed" dangerouslySetInnerHTML={{ __html: html }} />
        : <div className="whitespace-pre-wrap break-words text-base leading-relaxed">{look.text}</div>}
      {look.cut && <p aria-hidden className="mt-3 text-soft">…</p>}
    </div>
  )
  return (
    <div className="flex flex-col items-center gap-4 text-sm text-soft">
      <span className="[&>svg]:h-20 [&>svg]:w-20">{fileIcon(look?.mime_type ?? null, look?.is_text)}</span>
      {t('docs.noPreview')}
    </div>
  )
}
