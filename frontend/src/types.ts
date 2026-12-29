export interface ScanStatus {
  running: boolean
  processed: number
  total: number
  errors: number
  dupes_skipped: number
  /** Waiting photos whose file was not there, in a scan of the waiting ones. */
  not_found: number
  current_path: string | null
  /** What ended the scan before its end. */
  error: string | null
}

/** What opens the app window; `choice` is the id of a browser or 'tab'. */
export interface WindowBrowser {
  choice: string
  browsers: { id: string; name: string }[]
}

export interface MaintenanceStatus {
  running: boolean
  missing_images: number
  newly_missing: number
  recovered: number
  released_duplicates: number
}

export interface DuplicateImageInfo {
  id: number
  path: string
  scan_status: string
  similarity: string
  hamming_distance: number | null
  width: number | null
  height: number | null
  date: string | null
}

export interface DuplicateGroup {
  original: DuplicateImageInfo
  duplicates: DuplicateImageInfo[]
}

export interface Stats {
  total_images: number
  scanned: number
  no_face: number
  errors: number
  pending: number
  duplicates: number
  total_faces: number
  total_clusters: number
  noise_faces: number
  named_persons: number
}

export interface Cluster {
  id: number
  label: number
  face_count: number
  dismissed_count?: number
  person_id: number | null
  person_name: string | null
  person: DocumentPersonRef | null
  preview_face_ids: number[]
  is_private?: boolean
}

export interface FaceInfo {
  id: number
  image_id: number
  image_path: string
  bbox: number[]
  det_score: number
  date?: string | null
  dismissed?: boolean
}

export interface ImagePerson {
  person_id: number
  person_name: string | null
  face_id: number
  cluster_id: number
}

/** One face on a photo; without a person nobody has named it. */
export interface FaceOnPhoto {
  face_id: number
  cluster_id: number | null
  person_id: number | null
  person_name: string | null
}

export interface GraphNode {
  id: number
  name: string
  face_count: number
  photo_count: number
  thumbnail_face_id: number | null
  cluster_id: number | null
}

export interface GraphEdge {
  source: number
  target: number
  weight: number
  intimacy_score: number
}

export interface ConnectionsData {
  nodes: GraphNode[]
  edges: GraphEdge[]
}

export interface ImageItem {
  id: number
  path: string
  filename: string
  folder: string
  scan_status: 'pending' | 'done' | 'no_face' | 'error'
  error_msg: string | null
  scanned_at: string | null
  /** The date that counts: the one given by hand, or that of the file. */
  date: string | null
  /** `1950s`, `1950`, `1950-03` or `1950-03-04`, written by hand. */
  given_date: string | null
  exif_date: string | null
  meta_json: string | null
  face_count: number
  first_face_id: number | null
  /** The named people on it. */
  person_ids: number[]
  is_private: boolean
  missing: boolean
  missing_since: string | null
  unavailable: boolean
}

export interface LibraryRoot {
  id: number
  stable_id: string
  name: string
  kind: 'project' | 'external'
  location: string | null
  last_known_path: string | null
  reachable: boolean
  image_count: number
  missing_count: number
}

export interface ImagesPage {
  total: number
  page: number
  page_size: number
  status_counts: { done: number; no_face: number; error: number; pending: number }
  private_count: number
  missing_count: number
  items: ImageItem[]
}

export interface ClusterConnection {
  person_id: number
  person_name: string
  shared_photos: number
  intimacy_score: number
  cluster_id: number | null
  thumbnail_face_id: number | null
}

export interface SimilarFaceInfo extends FaceInfo {
  similarity: number
}

export interface Project {
  id: string
  name: string
  created: string
  is_active: boolean
  /** Person the tree opens on, and who the assistant treats as "I". */
  default_proband_id?: number | null
}

export interface FsItem {
  name: string
  path: string
  is_drive: boolean
}

export interface FsListing {
  path: string
  parent: string | null
  items: FsItem[]
}

export interface LinkedCluster {
  id: number
  label: number
  face_count: number
  preview_face_ids?: number[]
}

/** One occupation or one school; what is not known is not there. Dates may be a year, or a year and a month. */
export interface Position { what?: string; place?: string; date_from?: string; date_to?: string }

export interface PersonFull {
  id: number
  name: string | null
  is_private: boolean
  /** Somebody held back by the sender of an archive: relations only, no name. */
  is_placeholder: boolean
  title: string | null
  last_name: string | null
  first_name: string | null
  middle_name: string | null
  nickname: string | null
  sex: 'M' | 'F' | null
  birth_year: number | null
  birth_place: string | null
  birth_date: string | null
  christening_year: number | null
  christening_place: string | null
  christening_date: string | null
  death_year: number | null
  death_place: string | null
  death_date: string | null
  burial_year: number | null
  burial_place: string | null
  burial_date: string | null
  /** The first of `occupations`, in words; `education` the same. Sending the list sets both. */
  occupation: string | null
  occupations: Position[]
  educations: Position[]
  religion: string | null
  nationality: string | null
  cause_of_death: string | null
  education: string | null
  notes: string | null
  hidden_auto_events: string[]
  thumbnail_face_id: number | null
  face_count: number
  clusters: LinkedCluster[]
}

export interface Relation {
  id: number
  type: 'parent' | 'spouse' | 'sibling'
  person_a_id: number
  person_b_id: number
  marriage_year: number | null
  marriage_place: string | null
  divorce_year: number | null
  divorce_place: string | null
  is_private: boolean
}

/** Linked-person stub on a document — carries name parts so the UI can honour the name-order setting. */
export interface DocumentPersonRef {
  id: number
  name: string | null
  title: string | null
  first_name: string | null
  middle_name: string | null
  last_name: string | null
}

export interface DocumentImageRef {
  id: number
  image_id: number
  image_path: string | null
  caption: string | null
  sort_order: number
}

/** An extra file on a document beyond its primary one — e.g. page 2 of a scanned letter. */
export interface DocumentFileRef {
  id: number
  filename: string
  mime_type: string | null
  sort_order: number
}

export interface PersonDocument {
  id: number
  /** Original single owner; null when the document belongs to no one. See `persons`. */
  person_id: number | null
  stored_name: string
  filename: string
  mime_type: string | null
  title: string | null
  doc_type: string | null
  year: number | null
  /** ISO partial: "YYYY" | "YYYY-MM" | "YYYY-MM-DD" — the document's own date, kept in sync with `year`. */
  date: string | null
  description: string | null
  created_at: string | null
  is_private: boolean
  /** Written inside the app: Markdown body, editable in the text editor. */
  is_text: boolean
  source_id: number | null
  persons: DocumentPersonRef[]
  /** [n] references in the Markdown body — text documents only. */
  citations: NoteCitation[]
  /** Library photos attached to the body — text documents only. */
  images: DocumentImageRef[]
  /** Extra files beyond the primary one, from a multi-file upload. */
  files: DocumentFileRef[]
  /** [n] references in the `description` field. */
  description_citations: NoteCitation[]
}

export interface DocumentType {
  id: number
  key: string
  label: string
  sort_order: number
}

export interface Source {
  id: number
  title: string
  source_type: string | null  // register|census|book|audio|website|oral|other
  author: string | null
  year: number | null
  publisher: string | null
  location: string | null
  url: string | null
  description: string | null
  document_id: number | null
  event_id: number | null
  created_at: string | null
  citation_count: number
}

export interface NoteCitation {
  id: number
  note_id: number
  source_id: number | null
  marker: number
  detail: string | null
  custom_label: string | null
  source_title: string | null
  source_type: string | null
  source_document_id: number | null
  source_event_id: number | null
  source_year: number | null
  source_author: string | null
}

export interface PersonNote {
  id: number
  person_id: number
  title: string | null
  content: string
  sort_order: number
  created_at: string | null
  updated_at: string | null
  is_private: boolean
  citations: NoteCitation[]
}

export interface DocumentNote {
  id: number
  document_id: number
  title: string | null
  content: string
  sort_order: number
  created_at: string | null
  updated_at: string | null
  citations: NoteCitation[]
}

export interface Citation {
  id: number
  source_id: number
  person_id: number
  // Set for a fact the relation carries rather than the person — a marriage.
  // Both spouses' panels are served the same citation.
  relation_id: number | null
  fact: string | null   // birth|christening|death|burial|occupation|marriage|general
  detail: string | null
  notes: string | null
  source_title: string | null
  source_type: string | null
  source_document_id: number | null
  source_year: number | null
  source_author: string | null
}

export interface EventPerson {
  id: number           // event_persons.id
  person_id: number
  role: string         // primary | participant
  featured: boolean
  person_name: string | null
  thumbnail_face_id: number | null
  /** Face cropped from this event's own photos; null if the person isn't
   *  recognised in any of them. Prefer this over thumbnail_face_id on chips. */
  event_face_id: number | null
}

export interface EventImage {
  id: number           // event_images.id
  image_id: number
  image_path: string | null
  first_face_id: number | null
}

// ── GEDCOM import ─────────────────────────────────────────────────────────────

export type GedcomImportAction = 'merge' | 'create' | 'skip'

export interface GedcomImportMatch {
  id: number
  name: string
  birth_year: number | null
  confidence: 'exact' | 'high' | 'low'
}

export interface GedcomImportPersonRelative {
  role: 'parent' | 'spouse' | 'child'
  name: string
}

export interface GedcomImportPerson {
  xref: string
  name: string | null
  first_name: string | null
  last_name: string | null
  birth_year: number | null
  birth_place: string | null
  death_year: number | null
  sex: 'M' | 'F' | null
  events_count: number
  notes_count: number
  docs_count: number
  relatives: GedcomImportPersonRelative[]
  suggested_match: GedcomImportMatch | null
  action: GedcomImportAction
  merge_with_id: number | null
}

export interface GedcomPreview {
  token: string
  persons: GedcomImportPerson[]
  relations_count: number
  events_count: number
  sources_count: number
  notes_count: number
  documents_count: number
}

export interface GedcomImportDecision {
  xref: string
  action: GedcomImportAction
  merge_with_id: number | null
}

export interface GedcomImportStats {
  persons_created: number
  persons_merged: number
  persons_skipped: number
  relations_added: number
  events_added: number
  sources_added: number
  notes_added: number
  documents_added: number
  rollback_available?: boolean
}

export interface GedcomRollbackStatus {
  available: boolean
  expires_in_seconds?: number
}

// ── ZIP merge import ──────────────────────────────────────────────────────────

export type MergeAction = 'merge' | 'create' | 'skip'

export interface MergeMatchSuggestion {
  id: number
  name: string | null
  first_name: string | null
  last_name: string | null
  birth_year: number | null
  confidence: 'exact' | 'high' | 'low'
  match_source?: 'name' | 'family'
  context_conflict?: boolean
}

export interface MergePersonEntry {
  incoming_id: number
  is_placeholder?: boolean
  name: string | null
  first_name: string | null
  last_name: string | null
  birth_year: number | null
  death_year: number | null
  sex: 'M' | 'F' | null
  occupation: string | null
  birth_place: string | null
  suggested_match: MergeMatchSuggestion | null
  action: MergeAction
  merge_with_id: number | null
  new_fields: Record<string, unknown>
  context_status: 'confirmed' | 'conflict' | 'none'
  incoming_family: { role: string; name: string; birth_year: number | null }[]
}

export interface MergePreviewResponse {
  token: string
  /** Who sent this archive and under which profile. Null for a plain project
   *  export, and for anything made before share profiles existed. */
  share?: ShareManifest | null
  persons: MergePersonEntry[]
  relations_count: number
  events_count: number
  documents_count: number
  notes_count: number
  sources_count?: number
  images_count?: number
  clusters_count?: number
}

export interface MergeDecision {
  incoming_id: number
  action: MergeAction
  merge_with_id: number | null
}

export interface MergeOptions {
  include_documents: boolean
  include_events: boolean
  include_sources: boolean
  merge_strategy: 'fill_missing' | 'incoming_priority'
  include_images: boolean
}

export interface MergeStats {
  persons_created: number
  persons_merged: number
  persons_skipped: number
  relations_added: number
  events_added: number
  documents_added: number
  sources_added?: number
  rollback_available?: boolean
  images_imported?: number
  clusters_linked?: number
}

export interface PersonEvent {
  id: number
  event_type: string   // custom|military|education|emigration|immigration|occupation|award|religious|travel
  title: string | null
  date: string | null  // ISO partial
  year: number | null
  place: string | null
  description: string | null
  created_at: string | null
  updated_at: string | null
  is_private: boolean
  source_id: number | null
  persons: EventPerson[]
  images: EventImage[]
  /** `[n]` references inside `description` — same shape as a note's. */
  description_citations: NoteCitation[]
}

/**
 * One row of `GET /api/places` — a place the project already uses.
 *
 * The comma levels are split server-side by `backend/places.py`, which is the
 * only place that decides what counts as a house number. Nothing on this side
 * parses a place string.
 */
export interface PlaceUsage {
  /** The full string as written (the most common spelling of its variants). */
  value: string
  /** Accent- and case-folded `value`, for matching a typed query against. */
  key: string
  /** How many facts use it. */
  count: number
  /** True for a settlement-level row derived from addresses written in front of it. */
  is_settlement: boolean
  /** Folded settlement-and-above — what a map pin is keyed by. */
  settlement_key: string
  /** The settlement and everything above it, as written — the address detail removed. */
  canonical: string
  detail: string | null
  settlement: string | null
  region: string | null
  country: string | null
}

/**
 * One value already used in a small-vocabulary text field (occupation,
 * religion, nationality, education, cause of death, title).
 *
 * Which columns are registered is decided in `backend/field_values.py`; the
 * frontend never names a column.
 */
export interface FieldValue {
  /** The value as written — the most common spelling of its variants. */
  value: string
  /** Accent- and case-folded `value`, for matching a typed query against. */
  key: string
  /** How many records use it. */
  count: number
  /** True for a single term taken out of a value that lists several. */
  is_part: boolean
}

/** `GET /api/field-values` — field name → the values it already holds. */
export type FieldValueMap = Record<string, FieldValue[]>

export interface UpdateStatus {
  status: 'idle' | 'checking' | 'up_to_date' | 'dev_build' | 'update_available' | 'downloading' | 'ready' | 'applying' | 'error'
  current_version: string
  latest_version: string | null
  release_name: string | null
  release_url: string | null
  download_url: string | null
  downloaded: number
  total: number
  zip_path: string | null
  error: string | null
  /** Set when the previous restart was supposed to install a new version and came back on the old one. */
  install_failed: {
    expected: string
    current: string
    log: string
    detail: string | null
  } | null
}


// ── AI assistant ──────────────────────────────────────────────────────────────

export interface AiModel {
  id: string
  provider: string
  label: string
  /** The provider's own prose description, where it supplies one — Gemini
   *  does, Anthropic gives only a display name, OpenAI neither. */
  description?: string | null
  /** True when a manifest capability rule covers this id, so `caps` is
   *  trustworthy rather than the conservative unknown-model fallback. */
  known?: boolean
  /** False before the first successful discovery, when the list is just the
   *  provider's default model. */
  live?: boolean
  caps: {
    tools: boolean
    vision: boolean
    streaming: boolean
    prompt_cache: boolean
    /** Only present when the provider states its own limit — OpenAI does not. */
    context?: number
    max_output: number
  }
  pricing?: { in: number; out: number; cache_read?: number; cache_write?: number }
}

export interface AiModelCatalog {
  provider: string
  models: AiModel[]
  providers: AiProvider[]
  default: string
  /** When the live list was last fetched from the provider; null if never. */
  fetched_at: string | null
  /** True once a live list exists — false means these are manifest defaults. */
  live: boolean
  /** Set when a refresh was attempted and failed; the cached list still shows. */
  error: string | null
}

export interface AiProvider {
  id: string
  label: string
  default_model: string
  key_hint?: string
  console?: string
}

export interface AiSettings {
  provider: string
  model: string
  /** Masked for display only — the raw key never leaves the backend. */
  api_key_masked: string
  configured: boolean
  /** Which providers already have a key stored, so switching is one click. */
  configured_providers: Record<string, boolean>
  providers: AiProvider[]
  allow_private: boolean
  enabled: boolean
  caps: AiModel['caps']
}

/** A separate opt-in from `AiSettings` — enabling this sends specific names,
 *  places and years to a third-party search provider, not just to the AI
 *  provider chosen above. */
export interface WebResearchSettings {
  enabled: boolean
  /** Masked for display only — the raw key never leaves the backend. */
  api_key_masked: string
  configured: boolean
  daily_limit: number
  usage_today: number
}

export interface ChatThread {
  id: number
  title: string | null
  provider: string | null
  model: string | null
  created_at: string | null
  updated_at: string | null
}

export interface ChatToolCall {
  id: number | string
  name: string
  input: Record<string, unknown>
  result: unknown
  duration_ms: number | null
  is_error: boolean
}

export interface ChatMessage {
  id: number
  thread_id: number
  role: 'user' | 'assistant'
  content: string
  created_at: string | null
  input_tokens: number | null
  output_tokens: number | null
  cache_read_tokens: number | null
  tool_calls: ChatToolCall[]
}

/** One SSE frame from POST /api/ai/threads/{id}/stream. */
export type ChatStreamEvent =
  | { type: 'user_saved'; message_id: number; title: string | null }
  | { type: 'text'; text: string }
  | { type: 'tool_start'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_end'; id: string; name: string; result: unknown; duration_ms: number; is_error: boolean }
  | { type: 'notice'; message: string }
  | { type: 'error'; message: string; kind: string; retryable: boolean }
  | { type: 'saved'; message_id: number }
  | { type: 'done'; usage: { input: number; output: number; cache_read: number; cache_write: number }; failed: boolean; estimated_cost_usd: number | null }


/**
 * Document reading — a third opt-in, separate from the assistant's own and
 * from web research. Enabling it sends the scans themselves to the provider,
 * and it carries its own model choice: reading old handwriting and reasoning
 * over a family tree reward different models.
 *
 * `provider_choice` / `model_choice` are "" when the reader follows the
 * assistant's choice; `provider` / `model` are what it resolved to.
 */
export interface DocumentAiSettings {
  enabled: boolean
  provider: string
  model: string
  provider_choice: string
  model_choice: string
  follows_assistant: boolean
  configured: boolean
  vision: boolean
  monthly_pages: number
  usage_month: number
}

export type TranscriptRelevance = 'high' | 'medium' | 'low' | 'none'

/**
 * The relationship a page and the tree agree on — the only evidence that
 * reaches the top relevance level. Structured rather than a sentence so it can
 * render in the user's language and link to the people it names.
 */
export interface TranscriptCorroboration {
  kind: 'parent_child' | 'spouses' | 'siblings' | 'shared_parent'
  roles: (string | null)[]
  /** Which record on the page, as the register numbers it. A page holds many. */
  entry_no: number | null
  persons: {
    person_id: number
    first_name: string | null
    last_name: string | null
    role_on_page: string | null
  }[]
}

/** One file in a batch. `document_id` is set once the page has been imported. */
export interface TranscriptPage {
  id: number
  batch_id: number
  filename: string
  mime_type: string | null
  sort_order: number
  status: 'pending' | 'running' | 'done' | 'failed'
  method: string | null
  language: string | null
  relevance: TranscriptRelevance | null
  relevance_note: string | null
  corroboration: TranscriptCorroboration | null
  edited: boolean
  error: string | null
  model: string | null
  document_id: number | null
  input_tokens: number | null
  output_tokens: number | null
  created_at: string | null
  has_text: boolean
  /** The model reported more entries on the page than it transcribed. */
  incomplete: boolean
}

/** The same page with its text — only the single-page endpoint returns these. */
export interface TranscriptPageFull extends TranscriptPage {
  source_path: string | null
  text: string | null
  extraction: TranscriptExtraction | null
}

export interface TranscriptExtractionPerson {
  role: string | null
  first_name: string | null
  last_name: string | null
  age: number | null
  occupation: string | null
  religion: string | null
  residence: string | null
  note: string | null
}

export interface TranscriptExtraction {
  kind: string | null
  date: string | null
  place: string | null
  register: string | null
  persons: TranscriptExtractionPerson[]
  remarks: string | null
}

/** One tool call the batch report made against the project while writing. */
/**
 * One question asked about a batch, with the answer and what it looked up.
 * Stored on the batch, so opening a page an answer named does not lose it.
 */
export interface TranscriptQuestion {
  id: number
  question: string
  answer: string | null
  steps: TranscriptAnalysisStep[]
  error: string | null
  created_at: string | null
}

export interface TranscriptAnalysisStep {
  tool: string
  input: Record<string, unknown>
  result_preview: string
  result_chars: number
  is_error: boolean
  ms: number
}

/** A folder of scans being triaged. The files stay outside the project. */
export interface TranscriptBatch {
  id: number
  name: string
  folder: string | null
  created_at: string | null
  status: 'pending' | 'transcribing' | 'analysing' | 'ready' | 'failed'
  provider: string | null
  model: string | null
  analysis: string | null
  /** What the report looked up while writing — empty for a report that
   *  needed no lookups, or one written before this was recorded. */
  analysis_steps: TranscriptAnalysisStep[]
  questions: TranscriptQuestion[]
  analysis_error: string | null
  analysed_at: string | null
  counts: Record<string, number>
  relevance: Partial<Record<TranscriptRelevance, number>>
  imported: number
  total: number
}

export interface TranscriptBatchDetail extends TranscriptBatch {
  pages: TranscriptPage[]
}

/**
 * Phases run in order and phase 3 starts on its own once no page is unread —
 * the report is a statement about the whole folder, so it waits for it.
 */
export interface TranscriptStatus {
  running: boolean
  batch_id: number | null
  phase: 'idle' | 'transcribing' | 'matching' | 'analysing' | 'done' | 'failed'
  processed: number
  total: number
  failed: number
  current_name: string | null
  error: string | null
  /** Seconds spent in the current phase — the analysis reports no progress
   *  between its rounds, so this is what distinguishes thinking from hung. */
  phase_seconds: number | null
  quota: { used: number; limit: number; remaining: number }
}

// ── Share profiles ────────────────────────────────────────────────────────────

/** One selection rule. Which fields apply depends on `rule` — see
 *  `backend/share_filter.py`, which is the authority on the shape. */
/** What one exclusion row can leave out — mirrors EXCLUDABLE_KINDS in
 *  share_filter.py. `persons` removes them from the tree; the rest keep them
 *  and hold back one body of their material. */
export type ShareContentKind = 'persons' | 'documents' | 'images' | 'notes' | 'events'

export interface ShareRule {
  rule:
    | 'everyone'
    | 'persons'
    | 'only_person'
    | 'surname'
    | 'family_group_of'
    | 'ancestors_of'
    | 'descendants_of'
    | 'relatives_of'
    | 'common_line_with'
    // Rules that name records instead of people — see RECORD_RULES.
    | 'documents'
    | 'events'
    | 'images'
    | 'notes'
  ids?: number[]
  value?: string
  person_id?: number | null
  with_person_id?: number | null
  max_generations?: number | null
  max_steps?: number | null
  /** Only on an exclusion rule: what of these people is left out. Absent on a
   *  rule written before the two lists merged, and read as ['persons'] then. */
  content?: ShareContentKind[]
}

export interface ShareRules {
  include?: ShareRule[]
  /** What is left out — people, or just some of their material. */
  exclude?: ShareRule[]
  /** Read but never written: `exclude` absorbed it. Kept so a profile saved
   *  against the older shape still resolves. */
  strip?: ShareRule[]
  closure?: { spouses?: boolean; parents_of_included?: boolean }
  /** What stays at home for things to come as well, see `share_decide.py`. */
  stay?: ShareStay[]
  /** What to do when a signal speaks against a photo; one that is not named is asked about. Absent
   *  or null on a profile that asks nothing. */
  ask?: Partial<Record<ShareSignal, 'ask' | 'send' | 'stay'>> | null
  /** Set by the server: the rules that name records are all the decisions made by hand, so one
   *  that is missing when they come back is taken back. Never drop it. */
  records?: 'all'
}

/** A standing answer: it also holds for what comes later. */
export type ShareStay =
  /** With a `batch` it was said while sorting, and stands among the answers there. */
  | { by: 'folder'; root: string; path: string; batch?: string }
  | { by: 'period'; from: number | null; to: number | null; kinds?: ('images' | 'documents' | 'events')[] }
  | { by: 'place'; value: string }
  /** By `stable_id`, so that a deleted person's number cannot point at somebody else. */
  | { by: 'photos_with'; person: string }

/** What can speak against a photo or a document: SIGNALS in `share_decide.py`. */
export type ShareSignal = 'outsider' | 'private_event' | 'household' | 'unknown' | 'burst' | 'screenshot' | 'undated'

export interface ShareSortItem {
  id: number
  date: string | null
  signals: ShareSignal[]
  /** Who is on it and not in the profile. */
  people: number[]
  /** Only of a document. */
  label?: string | null
  mime?: string | null
}

/** Some of what waits, to be answered together. */
export interface ShareSortGroup {
  key: string
  kind: 'images' | 'documents'
  by: 'event' | 'folder' | 'time' | 'person'
  /** Nobody is named on these. They stay unless they are sent from here. */
  offer: boolean
  title: string | null
  person_id: number | null
  from: string | null
  to: string | null
  /** The events and folders in a group that is one only by its time, and how many more there are. */
  names: string[]
  more: number
  whole: ({ images: number; documents: number } & ({ by: 'event'; id: number } | { by: 'folder'; root: string; path: string })) | null
  cover: number[]
  items: ShareSortItem[]
}

export interface ShareSortingList {
  waiting: { images: number; documents: number }
  signals: { signal: ShareSignal; images: number; documents: number }[]
  groups: ShareSortGroup[]
}

export type ShareAnswered =
  | { signal: ShareSignal }
  | { stay: number; entry: ShareStay }
  | { kind: ShareKind; answer: 'always' | 'never'; label: string; at: string | null; ids: number[] }

/** What the profiles do with some objects, wherever in the app they were chosen. */
export interface ShareMembershipList {
  count: number
  private: number
  /** How many of them are never sent, in any profile. */
  anywhere: number
  profiles: {
    id: number
    name: string
    /** Something it should keep at home is gone, so nothing of it can be sent. */
    lost: boolean
    set: Record<'always' | 'never' | 'rules', number>
    answers: Record<ShareAnswer, number> | null
    /** For one object. */
    item: Omit<ShareItem, 'set'> | null
  }[]
}

/** Which single records a decision can be about. */
export type ShareKind = 'persons' | 'images' | 'documents' | 'events' | 'notes'

/** What `decide` found, for `restore`. Handed back as it came. */
export type ShareBefore = { kind: ShareKind; decisions: unknown[]; standing: unknown }

/** Why things stay, in numbers: part of every answer about a profile. */
export interface ShareSummary {
  waiting: { images: number; documents: number }
  stay_reasons: Record<ShareKind, Record<string, number>>
  /** Photos that went until events began to take theirs along. Only for a profile the user was not told about yet. */
  newly_home: number[]
  /** What came after the last sending, by what becomes of it; null if nothing was sent yet. */
  new: Record<'images' | 'documents' | 'events', Record<ShareAnswer, number>> | null
}

export type LivingPolicy = 'include' | 'redact' | 'exclude'

/** Scope the photographs to one person's near relatives. Degree is the
 *  ordinary genealogical one: parent 1, sibling 2, aunt 3, first cousin 4. */
export interface PhotoKinship {
  person_id: number | null
  max_degree: number | null
  include_spouses?: boolean
}

export interface ShareOptions {
  living_policy?: LivingPolicy
  lifespan_years?: number
  photo_kinship?: PhotoKinship | null
  include_notes?: boolean
  include_sources?: boolean
  include_events?: boolean
  include_documents?: boolean
  include_images?: boolean
  include_faceless?: boolean
  /** Made by "Everybody" on the hub's screen, which finds it again by this. */
  hub_everybody?: boolean
  /** Records from somebody else's branch that may be passed on, by table. */
  pulled?: Partial<Record<PullKind, number[]>>
  /** On an old profile that leaves out events, until the user has seen that their photos now stay too. */
  events_take_photos?: 'new'
  /** The highest number of each kind at the last sending. Written by the server alone. */
  last_sent?: { images: number; documents: number; events: number }
}

export interface ShareCounts {
  persons: number
  /** Private people who stay on as "?" because others are related through them. */
  placeholders?: number
  redacted: number
  relations: number
  documents: number
  events: number
  notes: number
  images: number
}

export interface ShareProfile {
  id: number
  name: string
  notes: string | null
  rules: ShareRules
  options: ShareOptions
  last_exported_at: string | null
  last_export_counts: ShareCounts | null
  created_at: string | null
  updated_at: string | null
}

export interface SharePreview extends ShareSummary {
  person_ids: number[]
  redact_ids: number[]
  /** kind -> the people whose material of that kind is held back. */
  strips: Record<ShareContentKind, number[]>
  /** Whose photos decide which images travel; null when not narrowed. */
  photo_person_ids: number[] | null
  living_policy: LivingPolicy
  counts: ShareCounts
  /** How many of the chosen people may be alive. */
  living: number
  at_home: ShareAtHome
}

/** What the user said should stay, and what stays with each of it. */
export interface ShareAtHome {
  events: { id: number; label: string; date: string | null; images: number; documents: number; cover: number | null
    /** Its photos that were chosen one by one, so they go in spite of it. */
    still_go: number[] }[]
  /** One for each entry of `rules.stay`, in the same order. */
  stay: { images: number; documents: number; events: number; cover: number | null }[]
  /** Kept at home one by one. */
  singles: { images: number; documents: number; notes: number }
  images: number
}

/** What there is to see of a document's first file. */
export interface DocumentLook {
  look: 'picture' | 'text' | 'none'
  /** The beginning of a text, and whether there is more of it. */
  text: string | null
  cut: boolean
  /** Of a PDF. */
  pages: number | null
  /** Another one when the file changes. */
  version: string | null
  mime_type: string | null
  is_text: boolean
  files: number
}

export type ShareAnswer = 'go' | 'wait' | 'stay'

/** One object, whether it goes with a profile, and why. */
export interface ShareItem {
  id: number
  label: string
  hint: string | null
  date: string | null
  person_ids: number[]
  answer: ShareAnswer
  reason: string
  /** The person, event, document or standing answer of the reason, or the people of a signal. */
  ref: { kind: string; id: number } | ShareStay | number[] | null
  ref_label: string | null
  /** What was said on the object itself. */
  set: 'always' | 'rules' | 'never'
}

export interface ShareStayChoices {
  folders: { root: string; name: string; path: string; images: number }[]
  places: { value: string; events: number }[]
  /** The `stable_id` of everybody, by number. */
  people: Record<number, string>
}

/** A held-back person's name still standing in a text that travels. */
export interface ShareNameInText {
  table: string
  id: number
  field: string
  person_id: number
  name: string | null
}

/** What an archive really holds, read out of the filtered database itself. */
export interface ShareContents extends ShareSummary {
  counts: ShareCounts
  people: (Pick<PersonFull, 'id' | 'name' | 'nickname' | 'is_placeholder'> & { redacted: boolean })[]
  photos: { id: number; date: string | null; filename: string }[]
  documents: { id: number; title: string | null; filename: string; year: number | null; person_id: number | null }[]
  events: { id: number; title: string | null; date: string | null; year: number | null }[]
  notes: { id: number; person_id: number; title: string | null }[]
  sources: { id: number; title: string; author: string | null; year: number | null }[]
  photos_with_held_back_people: { image_id: number; person_ids: number[] }[]
  texts_with_held_back_names: ShareNameInText[]
  /** Left-out people without whom the tree falls into separate parts, by gap. */
  splits_tree: number[][]
  /** Only when a package for the family hub was listed. */
  hub?: HubPackageInfo
  /** What came from somebody else's branch. It travels only when ticked. */
  pulled?: Partial<Record<PullKind, { id: number; label: string; person_ids: number[]; ticked: boolean }[]>>
}

// ── Family hub ────────────────────────────────────────────────────────────────

export type HubItemKind = 'people' | 'photos' | 'documents' | 'events' | 'notes'
/** `id` is null when the project no longer has it. */
export type HubItems = Record<HubItemKind, { id: number | null; label: string }[]>

export interface HubPackageInfo {
  /** Publishing has to name it, so only what was reviewed can be sent. */
  digest: string
  title: string
  /** The hub is empty, and this becomes the tree it keeps from then on. */
  first: boolean
  /** It goes to whoever's key it is, who settles it on the hub. */
  personal: boolean
  left_out: { kind: 'images' | 'documents'; id: number; reason: string; label: string }[]
  /** Null before the first publication. */
  changes: { published_at: string; same: boolean; added: HubItems; removed: HubItems; changed: HubItems } | null
}

export interface HubSettings {
  url: string
  has_key: boolean
  key_masked: string
  configured: boolean
  /** The key is one somebody made for themselves on the hub, not that of its owner. */
  personal: boolean
  /** As the hub calls its tree; empty after an address and a key were only written down. */
  title: string
  /** Plain http on the home network, which the user has agreed to. */
  open_network: boolean
}

export interface HubStatus extends HubSettings {
  waiting: number
  last_publication: { published_at: string; profile_id: number | null; counts: Record<string, number> } | null
}

export interface HubJob<T> {
  id: string | null
  kind: string | null
  running: boolean
  stage?: string
  done?: number
  total?: number
  error?: { code: string; message: string } | null
  result?: T | null
}

export interface HubLink {
  id: string
  name: string
  created_at: string
  revoked_at: string | null
  /** Event links only. */
  expires_at?: string
  /** Member links only: somebody else's app may take the branch over with it. */
  can_download?: boolean
}

export type PullKind = 'persons' | 'relations' | 'images' | 'documents' | 'events' | 'person_notes' | 'sources'

/** Somebody else's branch, connected with the link they gave. */
export interface HubBranch {
  id: string
  title: string
  address: string
  pulled_at: string | null
  undoable: boolean
}

export interface PullChange {
  field: string
  base: string | number | string[] | Position[] | null
  mine: string | number | string[] | Position[] | null
  theirs: string | number | string[] | Position[] | null
  conflict: boolean
  /** The rest only with the hub's live tree: who changed it, and what sending it would mean. */
  side?: 'theirs' | 'both' | 'mine'
  can_send?: boolean
  names_private?: boolean
  hides?: boolean
  here_ids?: number[]
}

export interface PullRecord {
  id: string
  status: 'new' | 'changed' | 'gone' | 'left_out' | 'mine' | 'only_here'
  people: string[]
  label: string
  type: string | null
  date: string | number | null
  changes: PullChange[]
  person?: MergePersonEntry | null
  /** The rest only with the hub's live tree. `here_id` is its number in this project. */
  here_id?: number
  along?: { kind: PullKind; label: string; type: string | null; people: string[] }[]
  /** Photos the hub does not have, which go with it when it is sent: their numbers here. */
  photos_along?: number[]
  blocked?: boolean
  changed_here?: boolean
  names_private?: boolean
  /** The profile of the last publication does not send it. */
  kept_home?: boolean
  /** The profile sends this person as a name only. */
  name_only?: boolean
}

/** A downloaded branch compared with the project (`hub_pull.py`). People are named by id. */
export interface PullPreview {
  token: string
  branch_id: string
  title: string
  published_at: string
  first: boolean
  last_pulled_at: string | null
  /** Only with the hub's live tree: whose choice `kept_home` is, and whether that profile is gone. */
  kept_by?: string | null
  kept_lost?: boolean
  /** How many people that profile sends as a name only. What is known of them here is not offered. */
  kept_names?: number
  names: Record<string, Pick<PersonFull, 'name' | 'title' | 'last_name' | 'first_name' | 'middle_name'
    | 'birth_date' | 'birth_place' | 'death_date' | 'occupation' | 'is_placeholder'>>
  family: [Relation['type'], string, string][]
  records: Record<PullKind, PullRecord[]>
  /** The hub's live tree, compared in both directions (`hub_home.py`). */
  home?: boolean
  still_there?: StillThere
}

/** What is private here and still on the hub, in the hub's words. Only this computer is told. `there` is its page on the hub. */
export interface StillThere extends Pick<PullPreview, 'names' | 'family'> {
  records: (Pick<PullRecord, 'id' | 'people' | 'label' | 'type' | 'date' | 'here_id'> & { kind: PullKind; there: string | null })[]
}

export interface PullChoice {
  token: string
  persons: Record<string, MergeAction>
  take: Partial<Record<PullKind, string[]>>
  fields: Partial<Record<PullKind, Record<string, string[]>>>
  send?: Partial<Record<PullKind, string[]>>
  send_fields?: Partial<Record<PullKind, Record<string, string[]>>>
  remove?: Partial<Record<PullKind, string[]>>
}

export interface PullResult {
  created: Partial<Record<PullKind, number>>
  changed: Partial<Record<PullKind, number>>
  photos_saved: number
  /** Ticked, but they did not fit. */
  not_taken: number
  /** Only with the hub's live tree. */
  sent?: number
  open?: number | null
  left_out?: number
  removed?: Partial<Record<PullKind, number>>
  copy?: string
}

export interface HubContribution {
  id: number
  kind: 'photo' | 'identify' | 'story' | 'correction' | 'relative'
  author: string
  sent_at: string | null
  status: 'new' | 'accepted' | 'rejected'
  payload: Partial<Record<
    'note' | 'name' | 'text' | 'field' | 'seen' | 'value' | 'reason' | 'relation' | 'last_name' | 'first_name'
    | 'birth_date' | 'birth_place' | 'death_date', string>>
  file: { name: string; type: string; saved: boolean } | null
  about_person: boolean
  about_photo: boolean
  person_id: number | null
  image_id: number | null
  people_on_photo: number[]
  face_id: number | null
  face_person_id: number | null
  /** The library already has this very photo. */
  known_image_id: number | null
  present_value: string | null
  suggested_value: string | null
  /** The project changed since the sender saw it. */
  conflict: boolean
}

/** What the user settled on; whatever is left out is taken as it was sent. */
export interface HubAcceptance {
  person_id?: number | null
  existing_person_id?: number | null
  new_person?: Record<string, string>
  title?: string
  text?: string
  value?: string
  replaces?: string
}

/** `share.json` from an incoming archive. Absent from a plain project export. */
export interface ShareManifest {
  export_id: string
  exported_at: string
  profile: string | null
  sender: string | null
  source_project_id: string | null
  living_policy: LivingPolicy | null
  redacted_persons: number
  /** kind -> how many people had that material held back. */
  stripped?: Record<string, number>
  photo_kinship?: Omit<PhotoKinship, 'person_id'> | null
  counts: Record<string, number>
}
