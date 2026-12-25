/** Texts the family wrote. */
import { useMemo } from 'react'
import { plainMentions, renderMarkdown } from '../markdown'
import { useT } from '../SettingsContext'
import { useDocumentText } from './data'
import { href, navigate } from './route'
import { Sheet } from './Sheet'
import { Problem } from './states'

/** A name in it opens the person. */
export function StoryText({ text, className = '' }: { text: string; className?: string }) {
  // The numbers of sources would lead nowhere here, and neither would the other references of the desktop app.
  const html = useMemo(() => renderMarkdown(text.replace(/\s*\[\d+\](?!\()/g, '').replace(/\[([^\]]+)\]\(#(?:img|people|doc|page)-[\d,]+\)/g, '$1'), []), [text])
  return <div className={`story-text ${className}`} dangerouslySetInnerHTML={{ __html: html }} onClick={e => {
    const to = (e.target as Element).closest('a')?.getAttribute('href')
    if (!to?.startsWith('#')) return
    e.preventDefault()      // the part after # is the page's own address
    const id = to.match(/^#person-ref-(\d+)$/)?.[1]
    if (id) navigate(href('person', id))
  }} />
}

/** A document that was written in the app, over the page: `value` is `12:Title`. */
export function TextSheet({ tree, value, onClose }: { tree: string; value: string; onClose: () => void }) {
  const t = useT(), id = Number(value.split(':')[0]), text = useDocumentText(tree, id)
  return (
    <Sheet title={plainMentions(value.slice(value.indexOf(':') + 1))} onClose={onClose}>
      <div className="px-5 pb-8">
        {text.data ? <StoryText text={text.data.content} className="leading-relaxed" /> : text.error ? <Problem error={text.error} retry={() => text.refetch()} /> : <p role="status" className="text-soft">{t('hub.loading')}</p>}
      </div>
    </Sheet>
  )
}
