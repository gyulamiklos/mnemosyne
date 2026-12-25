# Several hubs: one person in more than one family tree

Status: a plan for the user to decide on after the gathering; nothing is built · 2026-12-25 · follows [2026-12-24-shared-hub.md](2026-12-24-shared-hub.md).

**In short.** Keep one hub for one tree, and let a person have several, also beside each other on one server. The app keeps a connection to each. Nothing built so far prevents this. **One thing is needed before the server is set up: give the hub a name of its own under the domain** (`kovacs.example.org`, not `example.org`), because every link, QR code and connected app holds the address.

## 1. What the user sees

**Switching, in the browser and on the phone.** The menu shows the name of the tree, and under it *My other trees*. A tap opens the other hub at its own address. Each hub has its own sign-in, which lasts as today (30 days with a password, 180 with a link), so this is one tap in daily use. The list is kept **in the browser only**: no hub learns which other families somebody belongs to. The price: a new phone starts with an empty list, and each hub needs the others' addresses pasted once.

**A new tree** is made by whoever runs the server, as the first one is today. There is no button for it at first (question 2).

**The app.** The *Family hub* tab lists the project's hubs. Each has its title, the date of the last transfer, and the two buttons of today, which name the hub.

**What is sent where.** Each hub remembers **its own choice of people**: everybody to one, only the mother's side to another. That choice is used for sending *and* for comparing, so others are not even offered.

**Who stays at home.**
- *Private* means no hub at all, as today.
- *Not for this hub* is new, and comes from that hub's choice.
- *Came from another hub* is marked with that hub's name, and is sent on only when ticked.
- Taking somebody out of a choice deletes nothing on the hub, and the app has to say so.

## 2. Ways to build it

| | A. Separate hubs, the reader keeps the list | B. Several trees in one hub, one account | C. A, with one sign-in in front |
|---|---|---|---|
| **What it is** | Each tree has its own process, data folder and address | One `hub.db`, one address, a tree chosen after signing in | Hubs as in A, and a small service that knows the people and their hubs |
| **Work** | Small on the hub, medium in the app and in `deploy/` | Large: 8 tables, their unique indexes and every route get a tree; every role test again | A, and a new service that everything depends on |
| **Risk** | Low: the hub's code hardly changes | High: one forgotten condition shows one family to another | Medium: if the front is broken into or down, all hubs are |
| **Privacy** | Families are apart on the disk. Each can have another owner | One administrator of the server and one file hold everybody | The front knows who belongs to which families |
| **Backups** | One per tree; one goes back without the others | All go back together, unless a restore per tree is written | As A, and the front as well |
| **For the member** | A password for each hub | One password | One password |

**Recommendation: A.** A keeps families apart by folder and process, where B relies on a condition in each query. It also allows a hub on somebody else's server, which B alone cannot. C can be added later if several passwords are a nuisance. An empty, idle hub takes about 220 MB of memory, so the 2 GB server of `docs/hub-server.md` should hold a few; nobody has tried that under load.

**Order, if the user agrees:** (1) the app, whose part is the same in all three: several connections, a choice for each, the mark "came from". (2) `hub-local.sh` and `deploy/`: a hub by name. (3) The list in the hub's menu.

## 3. What ties one to one today

### The app: one project, one hub

| Where | What | Later |
|---|---|---|
| `connection_of`, `_keep_connection` in `backend/hub_client.py` | One `{url, key, title}` per project. `set_up` replaces it: connecting a second hub drops the key of the first | Cheap. Only these two know it (task 37) |
| `_hub()` in `backend/main.py` | Every `/api/hub/…` route means "the" hub | Cheap: the routes get a hub id, as `/api/hub/branches/{branch_id}/pull` has |
| `hub_status`, `hub_home_state` in `backend/main.py`; `last?.profile_id` in `HubTab.tsx` | The newest publication and comparison of **any** hub, so after changing hubs the screen shows the date of the other one | Cheap: the rows hold the branch |
| **`read_side(project_dir)` in `backend/hub_home.py`** | Compares everybody who is not private and knows no choice of people | **Medium, and needed first**: it needs the hub's choice, as `hub_sync.review` has with `selection` |
| **`both_ways`, `send` in `backend/hub_home.py`** | Do not say what came from elsewhere. *Send* does (`_pulled_items`, `_pulled_left_out`) | **Needed first**, see below |
| `HubLink.is_pulled` | Marks whole records. An occupation taken from hub A for a person who was here already is not marked | Medium: `HubPull.received_json` holds what each hub last had, so it can be worked out while comparing |
| `store_rollback` in `backend/gedcom_import.py` | One undo per project | Accept it, and say for which hub |

**Ready already:** `HubPublication`, `HubPull`, `HubLink` and `HubSubmission` hold the branch in every row.

**The gap, tried with the invented family:** an event and an occupation were taken home from one hub. The app was then compared with a hub it did not know (the same one, with the app's memory of it filed under another id). Both were offered as this computer's own, without a word about their origin, and both could be sent. The review under *Send* marks the event as coming from elsewhere, but not the occupation. Nothing is ticked beforehand, and with a single hub it does not matter. It can happen **today** to somebody who connects a project to a second hub. By the code, a branch taken over has the same gap. Until it is closed: one project, one hub.

### The hub: one hub, one tree

| Where | What | For A | For B |
|---|---|---|---|
| `live_tree` in `hub/database.py` (`CHECK (one = 1)`), `current` and `fill` in `hub/live.py` | One tree; 24 calls of `live.current` in `hub/app.py` | Stays | Costly |
| `accounts`, `invitations`, `drafts`, `uploads`, `links`, `app_keys`, `history`, `former_names` | No tree in them. The role and "who I am in the tree" are on the account; one draft, one upload and one key per account | Stays | **The costly part** |
| `by_name`, `_check_free`, `_was_called` in `hub/accounts.py` | A name is unique in the whole hub | Stays | A refusal would tell that somebody is in another tree |
| `members`, `event_links`, `family_codes`, `submissions` | Hold the branch; a viewer's session can hold several (`open_member_session`) | Stays | Ready |
| `cookie_name` in `hub/app.py` | `hub_account` at home. A browser keeps cookies per computer, **not per port**: two hubs on one computer would sign each other's members out, and each would be sent the other's session | **Cheap, needed**: the port in the name | – |
| `__Host-` cookies, `/api` in `frontend/src/hub/api.ts`, `base: '/app/'` | A hub fills a whole host name; `example.org/kovacs` cannot work | Stays: a name for each hub | – |
| `deploy/setup.sh`, `common.sh`, `mnemosyne-hub.service`, `Caddyfile` | One service, folder, port and domain; a second run with another domain replaces the first | Medium: a name in each. `scripts/hub-local.sh` can do it already (`MNEMOSYNE_HUB_DIR`, `HUB_PORT`) | Stays |
| `branches.id` | The app knows a hub by it. A new tree made by **copying** a hub's folder would have the same id, and the app would take the two for one | Rule: never start a tree from a copy | – |

**Did tasks 37 to 39 make it harder?** For A, no: 37 made it easier, 38 and 39 change nothing. For B, 39 adds names compared across the whole hub. **Costly to change later:** only the address, once links are printed.

## 4. Questions for the user

1. **Is a password for each hub all right?** Recommended: yes, for a start. If not, it is way C.
2. **Who may make a new tree?** Recommended: only whoever runs the server.
3. **May something from one hub be sent to another?** Recommended: yes, one by one, with its origin shown.
4. **What is the first hub called under the domain?** Needed when the server is set up.
