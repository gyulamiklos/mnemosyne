from pydantic import BaseModel
from typing import Literal, Optional


class ScanStartRequest(BaseModel):
    path: str
    skip_duplicates: bool = False


class ScanStatusResponse(BaseModel):
    running: bool
    processed: int
    total: int
    errors: int
    dupes_skipped: int = 0
    not_found: int = 0
    current_path: Optional[str] = None
    error: Optional[str] = None


class DuplicateImageInfo(BaseModel):
    id: int
    path: str
    scan_status: str
    similarity: str  # 'exact' | 'near'
    hamming_distance: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None
    date: Optional[str] = None


class PhotoDates(BaseModel):
    image_ids: list[int]
    date: Optional[str] = None      # see photo_date.py; empty: the date of the file


class DuplicateGroup(BaseModel):
    original: DuplicateImageInfo
    duplicates: list[DuplicateImageInfo]


class ClusterRunRequest(BaseModel):
    eps: float = 0.4
    min_samples: int = 3
    min_det_score: float = 0.0


class ClusterResult(BaseModel):
    faces: int
    clusters: int
    noise: int


class ClusterNameRequest(BaseModel):
    person_name: str
    title: Optional[str] = None
    last_name: Optional[str] = None
    first_name: Optional[str] = None
    middle_name: Optional[str] = None
    nickname: Optional[str] = None


class FaceAssignRequest(BaseModel):
    cluster_id: int


class FacePersonRequest(BaseModel):
    person_id: int | None


class BatchFaceAssignRequest(BaseModel):
    face_ids: list[int]
    cluster_id: int


class CreateClusterRequest(BaseModel):
    face_ids: Optional[list[int]] = None
    person_name: Optional[str] = None
    title: Optional[str] = None
    last_name: Optional[str] = None
    first_name: Optional[str] = None
    middle_name: Optional[str] = None
    nickname: Optional[str] = None


class SourceCreate(BaseModel):
    title: str
    source_type: Optional[str] = None   # register|census|book|audio|website|oral|other
    author: Optional[str] = None
    year: Optional[int] = None
    publisher: Optional[str] = None
    location: Optional[str] = None
    url: Optional[str] = None
    description: Optional[str] = None
    document_id: Optional[int] = None
    event_id: Optional[int] = None


class SourceUpdate(BaseModel):
    title: Optional[str] = None
    source_type: Optional[str] = None
    author: Optional[str] = None
    year: Optional[int] = None
    publisher: Optional[str] = None
    location: Optional[str] = None
    url: Optional[str] = None
    description: Optional[str] = None


class CitationCreate(BaseModel):
    source_id: int
    fact: Optional[str] = None    # birth|christening|death|burial|occupation|marriage|general
    # Set for a fact carried by a relation rather than by the person alone — a
    # marriage. Must name a relation the person is part of.
    relation_id: Optional[int] = None
    detail: Optional[str] = None  # page / entry / audio timestamp
    notes: Optional[str] = None


class PromoteToSourceRequest(BaseModel):
    title: Optional[str] = None   # defaults to document filename/title
    source_type: Optional[str] = None


class NoteCreate(BaseModel):
    title: Optional[str] = None
    content: str = ''
    sort_order: int = 0


class NoteUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    sort_order: Optional[int] = None
    is_private: Optional[bool] = None


class NoteCitationCreate(BaseModel):
    source_id: Optional[int] = None   # NULL for custom-text citations
    marker: int
    detail: Optional[str] = None
    custom_label: Optional[str] = None  # free-text label when source_id is absent


class EventCreate(BaseModel):
    event_type: str = "custom"
    title: Optional[str] = None
    date: Optional[str] = None    # ISO partial
    year: Optional[int] = None
    place: Optional[str] = None
    description: Optional[str] = None
    person_id: Optional[int] = None   # primary person (optional for standalone events)
    extra_person_ids: list[int] = []  # additional participants from photo detection


class EventUpdate(BaseModel):
    event_type: Optional[str] = None
    title: Optional[str] = None
    date: Optional[str] = None
    year: Optional[int] = None
    place: Optional[str] = None
    description: Optional[str] = None
    is_private: Optional[bool] = None


class EventImageAdd(BaseModel):
    image_id: int


class EventPersonAdd(BaseModel):
    person_id: int
    role: str = "participant"


class BulkDownloadRequest(BaseModel):
    ids: list[int]
    include_notes: bool = True


class TextDocumentCreate(BaseModel):
    """A document written inside the app rather than uploaded."""
    title: Optional[str] = None
    doc_type: Optional[str] = "other"
    year: Optional[int] = None
    date: Optional[str] = None    # ISO partial
    description: Optional[str] = None
    content: str = ''
    person_ids: list[int] = []


class TextDocumentBody(BaseModel):
    content: str = ''


class DocumentImageAdd(BaseModel):
    image_id: int
    caption: Optional[str] = None


# ── AI assistant ──────────────────────────────────────────────────────────────

class AiSettingsUpdate(BaseModel):
    """Patch for the `ai` block in config.json.

    Omitted fields keep their stored value; `api_key=""` clears the key, which
    is how the UI disconnects. The key is write-only — no response ever carries
    it back unmasked.
    """
    provider: Optional[str] = None
    model: Optional[str] = None
    api_key: Optional[str] = None
    allow_private: Optional[bool] = None
    enabled: Optional[bool] = None
    # Only for OpenAI-compatible endpoints that are not OpenAI itself.
    base_url: Optional[str] = None


class WebResearchSettingsUpdate(BaseModel):
    """Patch for the `web_research` block — a separate opt-in from `ai`'s
    `allow_private`, which means something else entirely (whether the
    assistant may see the user's own data marked private, not whether it may
    send anything to a third-party search engine)."""
    enabled: Optional[bool] = None
    api_key: Optional[str] = None
    daily_limit: Optional[int] = None


class ChatThreadCreate(BaseModel):
    title: Optional[str] = None


class ChatThreadUpdate(BaseModel):
    title: str


class ChatSendRequest(BaseModel):
    message: str
    lang: str = 'en'
    name_order: str = 'en'
    style: str = 'structured'


class DocumentAiSettingsUpdate(BaseModel):
    """Patch for the `document_ai` block — a third opt-in, separate again from
    `ai` and `web_research`. Enabling it sends the scans themselves to the
    provider, which is a larger disclosure than the tree summary the assistant
    already sends, and it carries its own model choice because reading old
    handwriting and reasoning over a family tree reward different models.

    A `provider` or `model` of "" means "follow the assistant's choice"."""
    enabled: Optional[bool] = None
    provider: Optional[str] = None
    model: Optional[str] = None
    monthly_pages: Optional[int] = None


class TranscriptBatchCreate(BaseModel):
    """A folder of scans to be read. The files stay where they are — nothing
    is copied into the project until a page is imported."""
    folder: str
    name: Optional[str] = None
    recursive: bool = True


class TranscriptBatchStart(BaseModel):
    lang: str = 'en'
    name_order: str = 'en'
    # A failed page is not retried by default: a run that failed for a reason
    # that has not been fixed would just spend the budget again. Asking for it
    # is a separate button, not a side effect of pressing continue.
    retry_failed: bool = False
    # Read only these pages. Empty means every page still unread — the batch
    # case. Naming pages re-reads them whatever state they are in, which is
    # what "read this one again" means.
    page_ids: list[int] = []


class DocumentTranscribeRequest(BaseModel):
    """Read one of a document's own files with the vision model.

    `file_id` names an entry in `document_files`; omitted means the document's
    primary file. A multi-page scan is several files, and only the caller knows
    which page is on screen.
    """
    file_id: Optional[int] = None
    lang: str = 'en'


class TranscriptPageUpdate(BaseModel):
    """A hand-corrected transcript. Storing an edit marks the page so a later
    re-read cannot quietly discard the user's reading of a `[?]`."""
    text: Optional[str] = None


class TranscriptBatchAsk(BaseModel):
    """One question about one folder of scans.

    No history field: the conversation is stored on the batch and read back
    server-side. Letting the client send it would mean the follow-up context
    depended on which screen happened to be open, and it would put the loop's
    own internal message shapes within reach of anything that can post.
    """
    question: str
    lang: str = 'en'
    name_order: str = 'en'


class TranscriptPageImport(BaseModel):
    """Promote one page to a real Document, copying its file into the project."""
    person_ids: list[int] = []
    title: Optional[str] = None
    doc_type: Optional[str] = 'other'
    date: Optional[str] = None
    description: Optional[str] = None


# ── Share profiles ────────────────────────────────────────────────────────────

class ShareRulesPreview(BaseModel):
    """A rule set asked about before it has been saved anywhere.

    The editor needs an answer on every keystroke, and a profile that does not
    exist yet has no id to address — so the rules travel in the body rather
    than being looked up.
    """
    rules: dict = {}
    living_policy: str = 'redact'
    lifespan_years: int = 100
    # Scope the photographs to one person's near relatives. Travels in the body
    # like the rules do, because the profile may not be saved yet and a preview
    # computed without it would disagree with the archive.
    photo_kinship: Optional[dict] = None
    # The whole option set of the profile, content switches included. Wins over
    # the three fields above, which older callers send on their own.
    options: Optional[dict] = None
    # The saved profile these rules belong to: what was decided about single records counts too.
    profile_id: Optional[int] = None


class ShareContentsRequest(BaseModel):
    """A profile, saved or not, whose archive should be listed item by item."""
    rules: dict = {}
    options: dict = {}
    profile_id: Optional[int] = None


class ShareDecide(BaseModel):
    """A word on some records of one kind. `stay` and `ask` are the new standing answers as a whole."""
    kind: Literal["persons", "images", "documents", "events", "notes"]
    ids: list[int] = []
    answer: Literal["always", "never", "rules"]
    source: Literal["hand", "group"] = "hand"
    batch_label: Optional[str] = None
    batch: Optional[str] = None         # answers given one by one that belong together
    # Without the numbers it is stored at once: whoever goes through a group does not wait for them.
    numbers: bool = True
    stay: Optional[list[dict]] = None
    ask: Optional[dict[str, Literal["ask", "send", "stay"]]] = None


class ShareObjects(BaseModel):
    """Some objects of one kind, wherever in the app they were chosen."""
    kind: Literal["persons", "images", "documents", "events", "notes"]
    ids: list[int]


class ShareAnywhere(ShareObjects):
    never: bool


class ShareDecision(BaseModel):
    answer: Literal["always", "never"]
    source: Literal["hand", "group"] = "hand"
    content_hash: Optional[str] = None
    batch: Optional[str] = None
    batch_label: Optional[str] = None
    decided_at: Optional[str] = None


class ShareDecisionBefore(BaseModel):
    stable_id: str
    was: Optional[ShareDecision] = None


class ShareBefore(BaseModel):
    kind: Literal["persons", "images", "documents", "events", "notes"]
    decisions: list[ShareDecisionBefore] = []
    standing: Optional[dict] = None


class ShareRestore(BaseModel):
    """What `decide` answered as `before`."""
    before: ShareBefore


class HubSettingsUpdate(BaseModel):
    """Omitted fields keep their value; "" clears them."""
    url: Optional[str] = None
    key: Optional[str] = None


class HubConnect(BaseModel):
    """The code from the hub's page, or the address and the key by hand. `open_network`: the user
    accepts that this address is not encrypted."""
    code: str = ""
    url: str = ""
    key: str = ""
    open_network: bool = False


class HubPublishRequest(BaseModel):
    profile_id: int
    digest: str    # of the package the user reviewed
    first: bool = False    # it becomes the tree of an empty hub, as the review said


class HubMemberCreate(BaseModel):
    name: str
    can_download: bool = False


class HubBranchConnect(BaseModel):
    code: str    # a member link that may download
    open_network: bool = False


class HubPullApply(BaseModel):
    """What the user chose of a comparison. Records are named by the ids of `hub_pull.pull`."""
    token: str
    persons: dict[str, str] = {}                      # create / merge / skip
    take: dict[str, list[str]] = {}                   # {kind: new records}
    fields: dict[str, dict[str, list[str]]] = {}      # {kind: {record: fields to take over}}
    # Only with the hub's live tree, `hub_home.py`:
    send: dict[str, list[str]] = {}                   # {kind: records of this computer to send}
    send_fields: dict[str, dict[str, list[str]]] = {}
    remove: dict[str, list[str]] = {}                 # {kind: records that are gone there, to delete here}


class HubEventCreate(BaseModel):
    name: str
    expires_at: str    # ISO, with a time zone


class HubQrRequest(BaseModel):
    text: str


class HubAccept(BaseModel):
    """What the user settled on. Whatever is omitted is taken as it was sent."""
    person_id: Optional[int] = None             # who it is about, or who is on the photo
    existing_person_id: Optional[int] = None    # `relative`: somebody the tree already has
    new_person: Optional[dict] = None           # name parts, dates, places
    person_ids: Optional[list[int]] = None      # whom a document made from it belongs to
    title: Optional[str] = None
    text: Optional[str] = None
    value: Optional[str] = None
    replaces: Optional[str] = None              # the present value the user agreed to replace


class AppPageReport(BaseModel):
    id: str
    open: bool


class WindowBrowserChoice(BaseModel):
    choice: str


class ShareProfileCreate(BaseModel):
    name: str
    notes: Optional[str] = None
    rules: dict = {}
    options: dict = {}


class ShareProfileUpdate(BaseModel):
    name: Optional[str] = None
    notes: Optional[str] = None
    rules: Optional[dict] = None
    options: Optional[dict] = None
