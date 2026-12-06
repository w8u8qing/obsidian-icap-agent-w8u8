# What ICAP writes into notes

Format version **8** (2026-12-06). This is the contract between ICAP and any tool that reads a vault ICAP has worked in. Kept output is plain Obsidian Markdown: it must read well without the plugin, and nothing here depends on plugin data (`data.json`), whose shape is private and may change without notice.

Readers must ignore what they do not know: unknown callout types, unknown keys in a comment, unknown `kind:` values. A new key or kind is an additive change; removing or renaming one, or changing a meaning, bumps the version.

## Provenance: who wrote what

| Marker | Meaning |
|---|---|
| note property `generated-by: icap-agent` (legacy `icpa-agent`) | the note was created by the agent (`create_note`). Its text is not evidence of what the learner knows. The learner can turn this marker off in settings |
| `> [!gloss] term` | an explanation the agent gave and the learner kept. Agent text, not evidence of understanding. A `**Plainly.**` section means the learner asked for a plainer version, `**Deeper.**` for more; implicit feedback on depth. Since format 2 a comment above it records when (see [Glosses](#glosses)) |
| `> [!request] topic` | a kept record of requests to the agent: the learner's `**Request:**` lines are theirs, the replies are the agent's. Above a block with `record: live` it is still growing (see [Session notes](#session-notes)) |
| everything else | the learner's own writing, unless it is inside one of the callouts above |

## Live blocks

A recall, check, quiz, agent question or request in progress is an ```` ```icap-ask ```` fence (legacy ```` ```icpa-ask ````, still read, never written):

````
```icap-ask
id: q7f3a2
kind: recall
---
Explain RAII in your own words.
```
````

The header is `key: value` lines; `id` and `kind` are required. `kind` is one of `recall`, `check`, `quiz`, `agent`, `request`. `record: live` (since format 7, request blocks only) marks a block whose record is written into the note as it goes: the `[!request]` callout directly above the fence holds its finished rounds (see [Session notes](#session-notes)). `authored: yes` marks a block a person wrote by hand (for example in the guide); its body is the first question, with `- [ ] option` lines for a quiz and `choose: many` for multi-select. Live state (answers, feedback) is not in the file. A tool should treat a live block as "in progress" and read nothing from it.

Rewriting a legacy block upgrades its fence to `icap-ask`.

## Evidence: kept recalls, checks and quizzes

On *keep*, the fence is replaced in place by the record below. The comment line and the callout are one unit: the comment is always the line directly above the callout.

**Recall.** The learner's final words, then the feedback:

```markdown
RAII ties a resource's lifetime to an object's lifetime, so the destructor releases it.

<!-- icap recall id=q7f3a2 date=2026-11-06 verdict=holds topic="RAII" -->
> [!feedback] RAII · 2026-11-06 · ✓
> Right. One gap: …
```

The learner's words are the paragraph directly above the comment. When the answer has more than one paragraph, `paragraphs=N` says how many paragraphs above belong to it.

**Check** (*Check what I wrote*). The learner's text was already in the note; the record is only the callout, placed **directly after the paragraph that was checked**. Readers pair the two by adjacency.

```markdown
A covariance matrix holds the variance of each variable on its diagonal and …

<!-- icap check id=c1 date=2026-11-06 verdict=partly topic="Covariance matrix" -->
> [!feedback] Covariance matrix · 2026-11-06 · ≈
> The diagonal is right; the off-diagonal …
```

**Quiz.** One callout for the whole exercise. Each answered question carries its own mark; the comment carries the counts.

```markdown
<!-- icap quiz id=z1 date=2026-11-06 holds=2 partly=0 reconsider=1 topic="RAII" -->
> [!practice] Understanding check — RAII · 2026-11-06
> **1.** What releases the lock?
> *My answer:* the destructor ✓
>
> **2.** …
> *My answer:* … ?
```

A quiz answer can carry a Sources (出处) line below it. Each link gives the excerpt identifier, heading and inclusive, one-based line and column range as it appeared when the quiz started. The link opens its source in Obsidian. The final coverage line counts distinct excerpts cited by questions across the quiz and lists the IDs and starting coordinates of uncited excerpts. Earlier records can omit both. Neither line changes the question verdicts or counts in the comment.

### The comment

```
<!-- icap <kind> id=<block id> date=YYYY-MM-DD [verdict=…] [holds=N partly=N reconsider=N] [depth=…] [paragraphs=N] [topic="…"] -->
```

`<kind>` is `recall`, `check`, `quiz` or `gloss`. Fields are `key=value`, separated by spaces, in any order. A bare value has no spaces or quotes. A quoted value (`topic`) is wrapped in `"` and uses `\` as an escape: `\"` is a quote, `\>` is `>`, `\\` is a backslash. Writers escape every `>`, so a value never contains the `-->` that would end the comment. Values are on one line.

| Key | Present for | Meaning |
|---|---|---|
| `id` | all | the block's id, as in its fence while it was live |
| `date` | all | the local calendar day the block was kept. Interactions are short, so this is the day of the recall; the turns themselves carry no clock |
| `verdict` | recall, check | the last verdict the agent gave: `holds`, `partly`, `reconsider`. Absent when the agent gave none |
| `holds`, `partly`, `reconsider` | quiz | how many answered questions got each verdict |
| `topic` | all (format 2) | what the record is about, in the learner's or the note's words: the text they selected, else the section heading, else the note's name; for a gloss, the full term. Written by the plugin, never by an LLM. Readers use it as the record's concept name |
| `paragraphs` | recall, when > 1 | how many paragraphs above the comment are the learner's answer |
| `depth` | gloss | comma-separated follow-ups the learner asked for: `plainer` (*Plainly.*), `deeper` (*Deeper.*) |

The callout title repeats `date` and the verdict as a mark (`✓` holds, `≈` partly, `?` reconsider) after ` · ` separators, for the reader. A quiz title starts with `Understanding check — ` or `理解检验 — `, in the interface's language. When the title and the comment disagree, the comment wins: the title is for people and may be edited.

### Glosses

Since format 2 a kept gloss has a comment on the line above, like the evidence records, and its title is unchanged:

```markdown
<!-- icap gloss id=g4k2 date=2026-11-07 depth=plainer topic="rule of zero" -->
> [!gloss] rule of zero
> A class that owns no resource needs no destructor, copy or move members.
>
> **Plainly.**
> …
```

The title is cut at 60 characters; `topic` holds the full term.

### What is evidence of what

| Text | Evidence of | Strength |
|---|---|---|
| the learner's words above a recall callout | what they could produce from memory, judged by the verdict | strong |
| the paragraph above a check callout | what they wrote and had checked | strong |
| a quiz callout | recognition, per question | medium |
| notes the learner wrote (no markers) | exposure and some understanding | medium |
| `[!gloss]` with *Plainly.* / *Deeper.* | the depth that suited them | weak |
| agent-written text (`[!gloss]`, `[!request]` replies, `generated-by` notes) | nothing about the learner | none |

Records kept before format 1 have the callout without the comment and without the date in the title. Read them as evidence with an unknown date and, for recalls and checks, an unknown verdict; a `[!feedback]` from then may be a recall or a check, and both pair with the paragraph above. Without a `topic` (formats 1 and older, glosses before 2), the topic is the title without its trailing ` · date` and ` · mark`, and without a quiz's prefix.

### Reading a note

`src/dsl/records.ts` (`readRecords`) is the reference reader. `test/fixtures/format/` holds notes in every format, each with the JSON the reader must produce from it; other readers can test against the same pairs.

## Request records

A `[!request]` callout is read in rounds. A paragraph that starts with `**Request:**` (`**请求:**` in a Chinese interface) opens a round and is the learner's; what follows, up to the next such paragraph, is the agent's reply. A paragraph that starts with `**Files:**` (`**文件:**`) lists the files the agent created, changed or deleted: `**Files:** created [[A]] · changed [[B]] · deleted c.md`. Inside a code fence nothing is a marker. In a record kept at once (a request block's *keep a record*) the files line comes last and covers the whole conversation; in a session note's record each round ends with its own.

## Session notes

Since format 7 a conversation can be a note of its own. A session note has the property `icap: session` and `icap-id` (its block's id); the plugin sets only these two. Its body is one request block whose fence says `record: live`, and directly above the fence (only blank lines between) its `[!request]` record:

````markdown
---
icap: session
icap-id: q8k2d1x9a
---

> [!request] How does RAII release a lock?
> **Request:** How does [[RAII]] release a lock?
>
> The lock is held by an object; when it goes out of scope its destructor releases the lock.
>
> **Request:** Write that up as a note.
>
> Done: [[Notes/Lock guards|Lock guards]] explains it.
>
> **Files:** created [[Notes/Lock guards|Lock guards]]

```icap-ask
id: q8k2d1x9a
kind: request
record: live
---
Session
```
````

Each round is added to the end of the record when it finishes, never while the agent is still replying; what is already there is never rewritten. The record is the conversation: what the agent is told of the earlier rounds is read back from it, so a change the learner makes in it is what the agent sees next, and another device can go on from it. Tool calls, thinking, runtime commands (`/model`, `/compact`) and messages still waiting to be sent are not in it. Ending the session removes only the fence; the record stays. Readers read the record like any kept `[!request]` record; while the fence is there, it may still grow.

## Task notes

Since format 4, each note-making task, and each request block that amounts to a task, is also recorded as a note of its own, so that Obsidian's Bases (and any other tool) can list tasks by their properties. A request amounts to a task once its agent used a tool, created or changed a file, asked the learner something, or the conversation went past one round; a single question with a single answer stays in its block only. Explanations, recalls, checks and quizzes never get one. A task note is recognised by `icap: task`, not by where it is: the learner may rename or move it, and the plugin finds it again by `icap-id`.

```markdown
---
icap: task
icap-id: bq9ze7nt9zr
icap-status: done
icap-source:
  - "[[Contracts/Acme MSA]]"
icap-changed:
  - "[[Learning/Renewal terms]]"
icap-started: 2026-11-10T14:02:10
icap-ended: 2026-11-10T14:06:48
icap-cost: 0.0421
icap-tokens: 18452
icap-cache: 83
icap-model: anthropic/claude-sonnet-4-5
---

Summarise the renewal terms of this contract as a section "Renewal".

Asked in [[Contracts/Acme MSA]]; the conversation is in that note.
```

| Property | Type | Meaning |
|---|---|---|
| `icap` | text | `task` |
| `icap-id` | text | stable id of the task. For a request block it is the block's id: every round of that conversation updates the same note |
| `icap-status` | text | `running` the agent is working · `needs-you` it asked the learner something and waits · `review` it proposed an edit the learner has not applied or declined yet · `done` · `failed` · `cancelled` stopped by the learner, or it was running when Obsidian closed. `draft` and `queued` are reserved (a task not yet started); the plugin does not write them yet |
| `icap-source` | list of links | the note the task is about: where its request block is, or the note it was started from |
| `icap-changed` | list of links | files the task created or changed |
| `icap-started`, `icap-ended` | date & time, local | the latest run. `icap-ended` is absent while the task is `running`, `needs-you` or `review` |
| `icap-cost` | number, or the text `unknown` | US dollars for every run of the task so far (all rounds of a request block). An estimate from the model's list prices, unless the provider reported what it billed. `unknown` when it cannot be told: a model without list prices (a custom endpoint), or a task from before costs were recorded. Always present once a task has ended. A subscription login is not billed per token; the number is then what the same use would cost at list prices |
| `icap-tokens` | number | tokens in and out over those runs, cached ones included |
| `icap-cache` | number, 0–100 | the share of the prompt that was read from the provider's cache |
| `icap-model` | text, `provider/id` | the model of the latest run (since format 5). A task runs on its own model: the settings' model is only the default for a task that does not have one yet, and a request block's `/model` changes the model of that task |

A property without a value is absent (the cost is the exception: it says `unknown`). The plugin sets only these properties and leaves any other in the note alone; readers must ignore `icap-*` properties they do not know (`icap-apply`, `icap-scope`, `icap-parent` and others are reserved). The body is for people: the request in the learner's words, and where the conversation is. The conversation itself stays in the source note (the live block, then the `[!request]` record). A task note is never evidence of understanding.

What a task is doing right now (which file it reads, which step) is not in the note; it changes every second and would only create sync conflicts.

Task notes are written only when the learner turns on *Record tasks as notes* (off by default since format 6; a vault that already had `Activity.base` keeps them on). They go to `ICAP/Tasks/` (the folder is a setting), and the plugin generates `ICAP/Activity.base` once: the plugin's own `icap-activity` view first, then three table views over `icap == "task"` that need no plugin; the one over all tasks sums cost and tokens (Bases leaves `unknown` out of a sum). From then on it belongs to the learner and is never rewritten, with one exception: a base generated by format 4 is given the `icap-activity` view, once, as its first view. In a `.base` expression a hyphenated property must be written `note["icap-status"]` (a bare `icap-status` is read as a subtraction); as a column, group or display-name key it is `note.icap-status`.

## Visuals

An interactive visual is an ```` ```icap-ui ```` fence containing an HTML document, in an agent reply or an agent-created note. It is never evidence. Its state is not saved.

## Document cache

Not part of any note, but a stable format other tools may read. The `docs/` folder in the plugin's own folder (`.obsidian/plugins/icap-agent/docs/`, or wherever the vault's configuration folder is) holds what the plugin learned about each PDF, EPUB and Word document. The vault itself holds nothing of it. Earlier places, with the same contents: the hidden `.icap/docs/` in the vault (formats 3 to 5) and the visible `icap/docs/` (before format 3). The plugin moves an earlier cache the first time it reads a document, and removes the earlier folder when nothing else is in it.

```
docs/index.json            {"version": 1, "files": {"<vault path or absolute path>": {"hash", "size", "mtime"}}}
docs/<sha256>/tree.json    the document's structure
docs/<sha256>/text.json.gz a gzipped JSON array of strings: the text of each unit, in order
```

`<sha256>` is the hash of the file's bytes, so a renamed or copied file reuses its entry. A unit is a page (PDF) or a section (EPUB: a spine document, split where the table of contents points inside it; Word: the text under one heading). `tree.json`:

| Field | Meaning |
|---|---|
| `version` | `1` |
| `parser` | the parser version that wrote it; an older one is parsed again, keeping summaries of unchanged parts |
| `format`, `title`, `hash` | `pdf` / `epub` / `docx`, the document's title, the sha256 |
| `unit`, `units` | `page` or `section`, and how many |
| `toc_source` | where the structure came from: `bookmarks`, `nav` (EPUB table of contents), `headings` (Word heading styles), `detected` (layout), `pages` (none found: one node per unit), `unreadable` |
| `structure` | nodes `{node_id, title, start, end, summary?, nodes?}`; `start` and `end` are 1-based units, inclusive; `node_id` is four digits in reading order |
| `summary`, `summarized_by` | optional: the document's summary and the model that wrote the summaries |

Devices that sync the plugin's folder share the index; entries for paths outside the vault are kept even when a device can't see them. The cache can always be rebuilt: deleting it only means documents are read again.

## Changes

| Version | Date | Change |
|---|---|---|
| 1 | 2026-11-06 | kept recall, check and quiz callouts carry the date and verdict in the title and in an `<!-- icap … -->` comment |
| 2 | 2026-11-07 | quoted values in the comment; `topic` on every record; `paragraphs` on multi-paragraph recalls; kept glosses get a `gloss` comment with `date` and `depth`; reference reader and fixtures |
| 3 | 2026-11-10 | the document cache is the hidden `.icap/docs/` (before: the visible `icap/docs/`, same contents; moved on first use) |
| 4 | 2026-11-10 | task notes (`icap: task` and the `icap-*` properties) for request blocks and note-making tasks, and the generated `Activity.base`; `icap-cost` (a number or `unknown`), `icap-tokens`, `icap-cache` |
| 5 | 2026-11-10 | `icap-model` on task notes: the model of the latest run, `provider/id` |
| 6 | 2026-11-11 | the document cache moves to the plugin's own folder (before: `.icap/docs/` in the vault; moved on first use). Task notes are off until the learner turns them on |
| 7 | 2026-11-14 | session notes (`icap: session`, a request block with `record: live` whose `[!request]` record grows each round); request records read in rounds, with a `**Files:**` line per round in a session's record |
| 8 | 2026-12-06 | optional source links on individual kept quiz answers and the number of supplied excerpts cited by the questions |
