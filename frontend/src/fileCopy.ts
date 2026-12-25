/**
 * A copy of a chosen file. A phone can touch a photo while it hands it over, and a browser never again
 * reads a file whose time of change has moved since it was chosen. A file that is already being read is
 * read to its end. So call this for all files in the very event that brings them, before anything is awaited:
 * it opens them at once and then reads a few at a time.
 */
const AT_ONCE = 3, OPEN = 100
/** So long nothing may come before a file counts as unreadable: one that lies in a cloud takes its time. */
const SILENCE = 60_000
/** A film would not fit into the memory; it stays where it is. */
const LARGEST = 100 * 2 ** 20

let reading = 0, open = 0
const turns: (() => void)[] = []
const turn = () => reading < AT_ONCE ? (reading++, Promise.resolve()) : new Promise<void>(go => turns.push(go))
const next = () => { const go = turns.shift(); if (go) go(); else reading-- }

function begin(file: File) {
  const reader = file.stream().getReader(), first = reader.read()
  first.catch(() => { /* told when it is its turn */ })
  return { reader, first }
}
function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('silent')), SILENCE) })]).finally(() => clearTimeout(timer))
}

/** Null if it cannot be read. Asking again for the same file is useless, only choosing it again helps. */
export async function copyOf(file: File): Promise<File | null> {
  if (file.size > LARGEST) return file
  let begun: ReturnType<typeof begin> | undefined
  open++
  try {
    if (open <= OPEN) begun = begin(file)
    await turn()
    try {
      const { reader, first } = begun ??= begin(file), pieces: BlobPart[] = []
      for (let piece = await inTime(first); !piece.done; piece = await inTime(reader.read())) pieces.push(piece.value)
      const copy = new File(pieces, file.name, { type: file.type, lastModified: file.lastModified })
      // A browser without room for it says so only when it is read.
      await copy.slice(0, 1).arrayBuffer()
      return copy.size === file.size ? copy : null
    } finally { next() }
  } catch {
    begun?.reader.cancel().catch(() => { /* it is over anyway */ })
    return null
  } finally { open-- }
}
