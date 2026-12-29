/** The only place in the hub's page that knows URLs. */
import type { Alike, AppKey, AllEvents, AllPhotos, Change, Choice, Contribution, Decided, Draft, CodeEntry, FamilyCode, Found, Gatherings, HistoryPage, Home, Invited, KnownPlace, KnownValue, Me, Members, OneEvent, OnePerson, OnePhoto, OneProposal, PersonField, Role, Said, Scanned, Sent, SentVerdict, Sight, Told, Upload, WaitingPage, WholeTree, HidingPage } from './types'

/** `status` 0 means that no answer came at all. `wait` is in how many seconds it may be tried again. */
export class ApiError extends Error {
  constructor(readonly status: number, /** What the server said, in English. */ readonly detail = '', readonly wait = 0,
    /** Which changes of a proposal are still open or cannot be taken, and why; or which contribution stopped the others. */
    readonly about: { open?: { id: string; reason: string }[]; id?: string } = {}) {
    super(`HTTP ${status}`)
  }
}

/** The sentences of hub/drafts.py that the page has something better to say about. */
export const DRAFT_FROZEN = 'The draft is submitted and cannot be changed', OTHER_TREE = 'The tree is another one now, load it again'
export const PASSWORD_WRONG = 'The present password is wrong'
export const PERSON_SET = 'You are somebody in the tree already. Only an administrator can change it'

async function ask<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, body === undefined ? { method } : { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
  } catch {
    throw new ApiError(0)
  }
  if (!response.ok) {
    const said = await response.json().catch(() => null) ?? {}
    throw new ApiError(response.status, typeof said.detail === 'string' ? said.detail : '', Number(response.headers.get('Retry-After')) || 0, said)
  }
  return response.status === 204 ? undefined as T : response.json()
}

/** So long nothing may move before a connection counts as lost: some only fall silent. */
const SILENCE = 90_000
/** The body is the file, what is said about it stands in a header. `fetch` cannot tell how much has been sent. */
function sendFile(path: string, file: Blob, about: object, onPart: (part: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    let timer: ReturnType<typeof setTimeout>
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => request.abort(), SILENCE) }
    const lost = () => { clearTimeout(timer); reject(new ApiError(0)) }
    request.open('POST', `/api${path}`)
    request.setRequestHeader('X-Contribution', encodeURIComponent(JSON.stringify(about)))
    request.setRequestHeader('Content-Type', 'application/octet-stream')
    request.upload.onprogress = e => { alive(); if (e.lengthComputable && e.total) onPart(e.loaded / e.total) }
    request.onload = () => {
      clearTimeout(timer)
      if (request.status < 300) { resolve(); return }
      let detail = ''
      try { const said = JSON.parse(request.responseText).detail; if (typeof said === 'string') detail = said } catch { /* no JSON */ }
      reject(new ApiError(request.status, detail))
    }
    request.onerror = request.onabort = lost
    request.send(file)
    alive()
  })
}
const nameOf = (file: File) => file.name.slice(-300), noteOf = (note: string) => note.trim() ? { note: note.trim() } : {}

/** Numbers start from 1 in every tree, so an address says which one it means. */
const inTree = (project: string, more: Record<string, number> = {}) =>
  new URLSearchParams({ project, ...Object.fromEntries(Object.entries(more).map(([k, v]) => [k, String(v)])) })

export const api = {
  /** Null for somebody who is not signed in. */
  session: () => ask<Me>('/session').catch(e => { if (e instanceof ApiError && e.status === 401) return null; throw e }),
  signIn: (name: string, password: string) => ask<Me>('/session', 'POST', { name, password }),
  signOut: () => ask<void>('/session', 'DELETE'),
  invitation: (token: string) => ask<{ name: string; invited_by: string }>('/invitations/look', 'POST', { token }),
  accept: (token: string, name: string, password: string) => ask<Me>('/invitations/accept', 'POST', { token, name, password }),

  /** The token of a family code goes in the body, as that of an invitation. */
  scanned: (token: string) => ask<Scanned>('/family/look', 'POST', { token }),
  joinFamily: (token: string, name: string, password: string) => ask<Me>('/family/join', 'POST', { token, name, password }),
  /** Only for whoever came in with the link for a new one: all others are asked for the present one. */
  /** Without the present one only after a forgotten password. */
  choosePassword: (password: string, current = '') => ask<void>('/session/password', 'PUT', { current, new: password }),
  /** `project` is the tree the number was read from: that of an editor can be their draft. */
  sayWhoIAm: (project: string, person_id: number) => ask<void>(`/session/person?${inTree(project)}`, 'PUT', { person_id }),
  rename: (name: string, password: string) => ask<void>('/session/name', 'PUT', { name, ...password ? { password } : {} }),

  home: (today: string) => ask<Home>(`/home?${new URLSearchParams({ today })}`),
  search: (q: string) => ask<Found>(`/search?${new URLSearchParams({ q })}`),
  tree: () => ask<WholeTree>('/tree'),
  /** `id` is the tree the reader's own changes go to: the `draft` of an editor who has one, else the `live` one. */
  memberTree: () => ask<{ id: string; live: string; draft: string | null }>('/member/tree'),
  person: (id: number) => ask<OnePerson>(`/people/${id}`),
  photos: () => ask<AllPhotos>('/photos'),
  photo: (id: number) => ask<OnePhoto>(`/photos/${id}`),
  events: () => ask<AllEvents>('/timeline'),
  event: (id: number) => ask<OneEvent>(`/timeline/${id}`),
  documentText: (project: string, id: number) => ask<{ content: string }>(`/documents/${id}/text?${inTree(project)}`),
  places: (project: string) => ask<KnownPlace[]>(`/places?${inTree(project)}`),
  fieldValues: (project: string) => ask<Record<string, KnownValue[]>>(`/field-values?${inTree(project)}`),
  /** Into the draft of an editor, into the tree of an administrator. */
  changePerson: (project: string, id: number, fields: Partial<Record<PersonField, string | null>>) => ask<unknown>(`/persons/${id}?${inTree(project)}`, 'PATCH', fields),
  /** `box` in pixels of the photo: somebody whose face nobody has found. */
  addFace: (project: string, photo: number, box: number[], person_id: number) => ask<unknown>(`/images/${photo}/faces?${inTree(project)}`, 'POST', { box, person_id }),
  nameFace: (project: string, face: number, person_id: number) => ask<unknown>(`/faces/${face}/person?${inTree(project)}`, 'PUT', { person_id }),
  /** From a viewer; it waits for the review. `client_id` stays the same when it is sent again. */
  contribute: (project: string, client_id: string, said: Contribution) => ask<unknown>(`/contributions?${inTree(project)}`, 'POST', { client_id, ...said }),
  sendPhoto: {
    guest: (author: string, note: string) => (file: File, onPart: (part: number) => void) => sendFile('/event/photos', file, { filename: nameOf(file), author, ...noteOf(note) }, onPart),
    viewer: (note: string) => (file: File, onPart: (part: number) => void) => sendFile('/contributions/photo', file, { filename: nameOf(file), ...noteOf(note) }, onPart),
    /** Into the draft of an editor, into the tree of an administrator: asked each time which one it is now, because the first photo can make the draft. */
    member: async (file: File, onPart: (part: number) => void) => {
      const { id } = await ask<{ id: string }>('/member/tree')
      return sendFile(`/uploads/photo?${inTree(id)}`, file, { filename: nameOf(file) }, onPart)
    },
  },
  /** All that a guest can read. */
  guestEvent: () => ask<{ name: string }>('/event'),
  draft: () => ask<Draft>('/draft'),
  draftChanges: () => ask<Change[]>('/draft/changes'),
  draftTold: () => ask<Told>('/draft/told'),
  draftDecided: () => ask<Decided[]>('/draft/decided'),
  undoChange: (id: string) => ask<Draft>(`/draft/changes/${encodeURIComponent(id)}`, 'DELETE'),
  /** On to the review, or straight into the tree if this editor's work is not reviewed: then no draft is left. `choices` are theirs. */
  submitDraft: (message: string, choices: Record<string, Choice> = {}) => ask<Draft>('/draft/submit', 'POST', { ...message ? { message } : {}, ...Object.keys(choices).length ? { choices } : {} }),
  /** What they say first: where somebody else has written too. */
  undecided: () => ask<Told>('/draft/undecided'),
  /** Null while nothing waits to be settled. */
  upload: () => ask<Upload | null>('/upload'),
  /** Null takes an answer back; a person goes by their number. */
  answerUpload: (question: string, answer: string | Record<string, string> | null) => ask<Upload>('/upload/answer', 'POST', { question, answer }),
  takeUpload: (submit: boolean, message = '') => ask<{ taken: number; submitted: boolean; published: boolean }>('/upload/take', 'POST', { submit, ...message ? { message } : {} }),
  dropUpload: () => ask<void>('/upload', 'DELETE'),
  appKey: () => ask<AppKey>('/key'),
  /** `title` names the tree, if this code is the one that fills a new hub. */
  makeAppKey: (title: string) => ask<{ key: string; code: string }>('/key', 'POST', { title }),
  withdrawAppKey: () => ask<void>('/key', 'DELETE'),
  waiting: () => ask<{ total: number }>('/review?limit=1'),
  review: (state: 'waiting' | 'decided', offset: number, limit: number) => ask<WaitingPage>(`/review?${new URLSearchParams({ state, offset: String(offset), limit: String(limit) })}`),
  proposal: (id: string) => ask<OneProposal>(`/review/${encodeURIComponent(id)}`),
  /** Everything in one step. `version` is that of what was shown. */
  decide: (id: string, version: string, choices: Record<string, Choice>, message: string) => ask<{ state: OneProposal['state'] }>(`/review/${encodeURIComponent(id)}/decide`, 'POST', { version, choices, ...message ? { message } : {} }),
  giveBack: (id: string, version: string, message: string) => ask<unknown>(`/review/${encodeURIComponent(id)}/return`, 'POST', { version, message }),
  reject: (id: string, version: string, message: string) => ask<unknown>(`/review/${encodeURIComponent(id)}/reject`, 'POST', { version, ...message ? { message } : {} }),
  decideSent: (live: string, decisions: ({ id: string; version: string } & SentVerdict)[]) => ask<unknown>(`/review/contributions?${inTree(live)}`, 'POST', { decisions }),
  /** Looks at the photos a few at a time: ask again until `left` is 0. */
  alike: () => ask<Alike>('/review/alike'),
  history: (offset: number, limit: number) => ask<HistoryPage>(`/history?${new URLSearchParams({ offset: String(offset), limit: String(limit) })}`),
  historyEntry: (id: string) => ask<{ items: (Said | Sent)[] }>(`/history/${encodeURIComponent(id)}`),
  /** `live` is the tree one has seen the history of. */
  goBackTo: (id: string, live: string) => ask<unknown>(`/history/${encodeURIComponent(id)}/back`, 'POST', { live }),

  members: () => ask<Members>('/admin/members'),
  invite: (name: string, role: 'editor' | 'viewer', person_id: number | null) => ask<Invited>('/admin/invitations', 'POST', { name, role, person_id }),
  gatherings: () => ask<Gatherings>('/admin/gatherings'),
  makeGathering: (name: string, expires_at: string, event_id: number | null) => ask<Invited>('/admin/gatherings', 'POST', { name, expires_at, event_id }),
  withdrawGathering: (id: string) => ask<void>(`/admin/gatherings/${encodeURIComponent(id)}`, 'DELETE'),
  setRole: (id: string, role: 'administrator' | 'editor') => ask<void>(`/admin/members/${encodeURIComponent(id)}/role`, 'PUT', { role }),
  setPublishes: (id: string, publishes: boolean) => ask<void>(`/admin/members/${encodeURIComponent(id)}/publishes`, 'PUT', { publishes }),
  setPerson: (id: string, person_id: number | null) => ask<void>(`/admin/members/${encodeURIComponent(id)}/person`, 'PUT', { person_id }),
  approve: (id: string, person_id: number | null) => ask<void>(`/admin/members/${encodeURIComponent(id)}/approve`, 'POST', { person_id }),
  setSight: (id: string, sight: Exclude<Sight, 'nothing'>) => ask<void>(`/admin/members/${encodeURIComponent(id)}/sight`, 'PUT', { sight }),
  /** All that are hidden from now on. */
  hidePages: (hidden: HidingPage[]) => ask<void>('/admin/pages', 'PUT', { hidden }),
  codes: () => ask<FamilyCode[]>('/admin/codes'),
  makeCode: (code: { name: string; role: FamilyCode['role']; entry: CodeEntry; sight: Exclude<Sight, 'nothing'>; expires_at: string }) => ask<Invited>('/admin/codes', 'POST', code),
  withdrawCode: (id: string) => ask<void>(`/admin/codes/${encodeURIComponent(id)}`, 'DELETE'),
  /** Everybody who came with it, approved or not. The code goes on until it is withdrawn too. */
  sendAway: (id: string) => ask<void>(`/admin/codes/${encodeURIComponent(id)}/members`, 'DELETE'),
  /** The link with which they choose a new one. The old one ends at once. */
  forgetPassword: (id: string) => ask<Invited>(`/admin/members/${encodeURIComponent(id)}/password`, 'DELETE'),
  endSessions: (id: string) => ask<void>(`/admin/members/${encodeURIComponent(id)}/sessions`, 'DELETE'),
  remove: (id: string) => ask<void>(`/admin/members/${encodeURIComponent(id)}`, 'DELETE'),
}

export type Call = [url: string, init: RequestInit]
const fileCall = (path: string, file: File, about: object): Call =>
  [`/api${path}`, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream', 'X-Contribution': encodeURIComponent(JSON.stringify({ filename: nameOf(file), ...about })) } }]
/** The desktop app sends a document as one form; the hub takes the first file and then page after page. */
export const documentCall = (file: File, about: { title?: string; doc_type?: string; date?: string; person_ids: number[] }) => fileCall('/uploads/document', file, about)
export const describeCall = (document: number, description: string): Call => [`/api/documents/${document}`, said('PATCH', { description })]
export const dropCall = (document: number): Call => [`/api/documents/${document}`, said('DELETE')]
export const pageCall = (document: number, file: File) => fileCall(`/uploads/documents/${document}/page`, file, {})

const said = (method: string, body?: object): RequestInit => body ? { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : { method }
/** What the page on a computer reads and changes on a photo; the desktop app has these in other places. */
export const photoCalls = {
  one: (id: number): Call => [`/api/photos/${id}`, {}],
  mark: (id: number, box: number[], person_id: number): Call => [`/api/images/${id}/faces`, said('POST', { box, person_id })],
  /** Nobody: the face stays, without a name. */
  name: (face: number, person_id: number | null): Call => [`/api/faces/${face}/person`, said('PUT', { person_id })],
  unmark: (face: number): Call => [`/api/faces/${face}`, said('DELETE')],
}
/** What hub/tree.py sends as what it is (`SHOWN_TYPES`). Everything else, HTML and SVG above all, comes as a file to save. */
const SHOWN = new Set(['image/jpeg', 'application/pdf', 'text/plain', 'text/markdown', 'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/webm'])
export const isShown = (mime: string | null) => SHOWN.has(mime?.split(';')[0].trim().toLowerCase() ?? '')

/** The sizes are those that hub/allowlist.py lets through. */
export const photoUrl = (project: string, id: number, max_size: 320 | 640 | 1280 | 2560) => `/api/images/${id}/view?${inTree(project, { max_size })}`
export const faceUrl = (project: string, id: number, size: 160 | 320 = 160) => `/api/faces/${id}/thumbnail?${inTree(project, { size })}`
/** A photo or a recording that waits for the review. */
export const sentFileUrl = (id: string, max_size: 640 | 2560 = 640) => `/api/review/contributions/${encodeURIComponent(id)}/file?${new URLSearchParams({ max_size: String(max_size) })}`
/** The first file of a document, or one of its further pages. */
export const documentUrl = (project: string, id: number, page?: number) => `/api/documents/${id}/${page == null ? 'file' : `files/${page}`}?${inTree(project)}`
