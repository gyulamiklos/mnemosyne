---
paths:
  - "backend/ai/**"
  - "frontend/src/components/Assistant*.tsx"
---

# AI assistant and providers

Moved verbatim from CLAUDE.md; loads when a file matching `paths` is read.

## Practical advice — the AI assistant

- It is **read-only by three independent mechanisms** (`query_only` connection, tools-only data path, `mutates=True` rejected at registration). Keep all three; none is redundant.
- **Prefer one fat tool over three thin ones.** Walks, BFS and statistics belong server-side where ids cannot be conflated — see `get_ancestors` and `get_relationship_path`.
- **An empty result must not read as an absent fact, and a truncated list must announce itself.** Both rules exist because the model produced confident wrong answers without them.
- **The model cannot suspect an absence it has no way to detect.** The cached skeleton holds names, years and edges, which is enough to write a fluent answer that silently claims nothing else exists. So every person line carries `material` marks (`_content_marks`) and the prefix carries the project's totals (`build_inventory`). When you add data the assistant should notice, make it *visible in the prefix* — an instruction telling the model to remember to check is not a fix.
- **Prose must be reachable without a keyword.** `search_text` with no query lists the whole written corpus, `get_document` opens one in full. Anything the assistant can only find by guessing a search term is something it will eventually report as non-existent.
- **The primer must stay deterministic** — anything time- or order-dependent added to it destroys the prompt cache silently.
- Every new tool needs its `chat.tool.<name>` label in both dictionaries.
- **If an answer names something, opening it must not destroy the answer.** Batch questions started in component state; every answer names pages, and clicking one unmounted the panel and lost the conversation. Anything whose output invites navigation keeps its state where the navigation cannot reach it — here, on the batch (`transcript_questions`).
- **A question about working state is scoped to that state.** Batch questions (`answer_about_batch`, `POST .../batches/{id}/ask`) reach one batch's transcripts plus the project's read-only tools, and are asked from the reading screen. Do not put un-imported transcripts into the assistant's always-on corpus: the export deletes them, so a folder the user may discard would otherwise colour every unrelated answer. Both callers share `_run_agent` — add a third caller there, never by copying the loop.
- **Reading a file is not a chat tool.** Transcribing a scan happens once, out of band, and is stored as text (`transcript_pages`); the assistant then reads the *transcript* through the paths it already has. Putting the image in the conversation instead would mean widening the provider seam's text-only message shape in both adapters and re-sending the page on every turn.
- **A new payload type needs its own consent, not a new mode of an existing one.** `document_ai` is a third `config.json` block beside `ai` and `web_research` because sending photographs of documents is a different disclosure from sending a tree summary — with its own toggle, its own model choice, its own budget in `try_consume_doc_page`, and its own disclosure in `AssistantSetup.tsx`.
- **Ranking and matching stay in Python.** `_match_page` in `transcriber.py` scores pages against the tree in code and the model is told not to revise the marks — the same reason `get_ancestors` walks the line server-side. A name match whose year falls outside the person's lifespan is *demoted with a note*, never dropped: a same-name collision is information.
- **A tool with an external network dependency** (`ai/web_tools.py`'s `search_web`/`read_web_page`) is a second, independent opt-in from the assistant itself — its own `config.json` block, its own consent disclosure in `AssistantSetup.tsx`, its own quota enforced inside the handler (never as a prompt instruction alone), and its tool *definitions* withheld from the model entirely when off. Don't fold a network-dependent tool into `tools.py`'s always-on `REGISTRY`.

## Traps

- On a reasoning model the thinking is charged against the **same** output ceiling as the answer, so a budget sized for the answer returns an empty string with `finish_reason: "length"` — a failure that arrives looking like a success. `doc_reader.MAX_OUTPUT_TOKENS` is deliberately an order of magnitude above the transcript size, and both adapters turn a cut-off empty answer into an explicit error rather than reporting nothing.
- **A provider quirk is learned from the refusal, not declared in a manifest.** Some reasoning models reject `reasoning_effort` on `/v1/chat/completions` when the request *also* carries function tools — it breaks the batch report and not transcription, and no capability flag describes it because the model does support both separately. `OpenAICompatProvider` sends the request, believes the 400, retries with `reasoning_effort="none"` — **set, not removed**: dropping it returns the same 400, because these models do not default to no reasoning — and remembers the id in `_NO_EFFORT_WITH_TOOLS` for the process. Do not put the id in `models.json`. Read what the error asks for; it names the value it wants.
- **Never write a model list into a file.** `models.json` holds providers, family-level capability rules and prices — no model ids beyond `default_model` and the price table. The picker asks the provider. A curated "best model" list is wrong the day the next one ships and then argues with the live list beside it; the same goes for any `note` that ranks rather than describes.
- **Perception jobs go to the document reader, text jobs to the assistant** (`_text_job_settings`). Reading handwriting and writing prose are chosen for different reasons and the user configures them separately.
- **A prompt instruction is not a mechanism.** Where correctness depends on a shape, normalise or enforce it in code and let the prompt merely help. This is the same rule as `try_consume_doc_page` for quota and `_match_page` for ranking; it applies to output shape too.
