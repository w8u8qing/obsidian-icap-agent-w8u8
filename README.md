# ICAP Learning Agent

An Obsidian plugin for learning inside your own notes. There is no chat panel: explanations, questions and feedback appear in the note you are reading, and whatever you keep is plain Markdown. Its agent is [Pi](https://pi.dev), built into the plugin and connected to your own model provider; nothing else needs to be installed.

**[中文说明](README.zh-CN.md)** · Obsidian 1.11.4+ on desktop, iPhone, iPad and Android · English and Chinese interface

This independent fork by w8u8qing builds on zhanzihao's [ICAP Learning Agent 1.3.0](https://github.com/EdwinZhanCN/obsidian-icap-agent/tree/1.3.0). AI-assisted changes cover source selection for long-note quizzes, image delivery feedback, and file reviews when backups fail. They include regression tests for those behaviors. The original copyright notice and [MIT license](LICENSE) are retained.

![Selecting "angle of attack" opens an explanation under the paragraph](docs/images/explain.en.png)

## Features

- **Explain.** Select a word or passage; the explanation appears under it. Ask for deeper, an example, plainer, or a comparison, and keep it if it helped.
- **Recall.** Explain a section from memory. The agent answers what you actually wrote and asks a follow-up.
- **Check.** Quiz yourself on the selection, the current section or the whole note. Long passages draw on material throughout the scope, and later quizzes rotate the sample. The quiz skips ICAP exercise records. After answering, use the cited source to jump back to the passage. *Review missed quiz questions in this note* uses answers marked partly correct or worth reconsidering in kept quizzes.
- **Ask the agent here.** A request block anywhere in a note. Point at files with `[[` or `@`, use your Pi skills and commands with `/`, or paste an image. Keep writing while the agent works and choose *deliver now* to send a waiting message. A note under the request identifies skipped attachments and tells you when only image links reached the model. Regenerate or edit your last request.
- **Ask about this clip (desktop).** Open a vault MP4 in Obsidian or embed it in a note. Click *Ask about this clip*, type a question about the frozen frame and choose the note for the conversation. ICAP sends the frame and any cues overlapping the surrounding 30 seconds on each side from a matching SRT beside the video. The frame can be used without subtitles. Requires an image-capable model.
- **Local subtitles (Windows).** Right-click a vault MP4 and choose *Generate course subtitles*, or click *Generate subtitles* in the question window. You can keep watching while it runs. ICAP reuses a matching SRT that contains readable cues. If the original is empty or unreadable as subtitles, generation preserves it and writes a recovered copy beside it as `lecture.mp4.icap.srt` for a video named `lecture.mp4`.
  - **Engine and model.** In *Local subtitles*, choose *Automatic* or *FunASR · Paraformer (CUDA)*. Auto currently uses Paraformer for every course. Set the absolute path of a compatible local model pack, or leave it blank for `%LOCALAPPDATA%\ICAP\asr\models\paraformer`. Normal generation continues to reuse valid subtitles.
  - **Compare models.** Right-click a vault MP4 and choose *Transcribe a model comparison copy*. Each run transcribes from scratch and writes `ICAP-ASR/<video filename>/<time>-<engine>-<unique suffix>/<model pack name>.srt` beside the video. Change the model folder and repeat for another pack. Clip citations keep using the original or recovery sidecar.
  - **GPU setup (Windows, NVIDIA).** Put `ffmpeg.exe` on PATH or in `%LOCALAPPDATA%\ICAP\asr`; a previous `ICAP\whisper` FFmpeg installation also works. In PowerShell run `py -3.11 -m venv "$env:LOCALAPPDATA\ICAP\asr\venv"`. Using this environment's `Scripts\python.exe -m pip`, install matching `torch` and `torchaudio` versions from the [Windows CUDA selector](https://pytorch.org/get-started/locally/), then install `funasr`. Check this interpreter prints `True` for `-c "import torch; print(torch.cuda.is_available())"`.
  - **Offline model pack.** Put complete local PyTorch snapshots in three subfolders named [`asr` (Mandarin Paraformer)](https://huggingface.co/funasr/paraformer-zh), [`vad` (FSMN-VAD)](https://huggingface.co/funasr/fsmn-vad), and [`punc` (CT-Transformer)](https://huggingface.co/funasr/ct-punc). Include each model's `config.yaml`, `model.pt` and supporting files. Replace legacy sherpa-onnx INT8 weights with PyTorch snapshots. ICAP checks all three models for CUDA placement and reports loading failures. Audio decoding, preprocessing and file I/O can use the CPU.
- **Session notes.** *New session note* makes a conversation a note of its own: each finished round is written into it, so it syncs, links and searches like any note, and goes on from another device.
- **Documents.** PDFs, EPUBs and Word files in the vault become readable trees: the agent opens a book's table of contents, reads only the chapters it needs, and cites pages you can click.
- **Interactive visuals.** Sliders and diagrams you can drag, in a sandbox with no network.
- **Activity.** The status bar shows what the agent is doing and lists recent tasks: their status, what they cost (tokens, cache hits, price), and every file they created or changed. Turn on *Record tasks as notes* and every task that does real work also gets a note with properties, listed in a native Base (`ICAP/Activity.base`) you can filter, group and change; a task's name leads back to where you asked.

![A request block: notes made from a PDF, with the edit to an existing note proposed as a diff](docs/images/request.en.png)

Edits to your existing notes are proposed as a diff and applied only when you accept them. Notes stay readable without the plugin. The name comes from the ICAP framework (Chi & Wylie, 2014): learning deepens from **P**assive to **A**ctive, **C**onstructive and **I**nteractive.

## Install

This fork uses the upstream plugin ID, `icap-agent`. To try this branch in a separate vault, follow the [build instructions](CONTRIBUTING.md), initialize the submodule, install dependencies, run `pnpm build` and `pnpm vault`, then open the generated `dev-vault` folder in Obsidian.

For the upstream release, open **Settings → Community plugins → Browse** in Obsidian, search for **ICAP Learning Agent**, then **Install** and **Enable**.

To install by hand instead, download `main.js`, `manifest.json` and `styles.css` from the latest [release](https://github.com/EdwinZhanCN/obsidian-icap-agent/releases) into `<your vault>/.obsidian/plugins/icap-agent/`, and enable the plugin there.

The first launch opens a guide note that walks through every interaction. Coming from ICPA (`icpa-agent`)? ICAP imports its settings on first start; then remove the old plugin.

## Connect a model

Open **Settings → ICAP Learning Agent → Model providers → Log in…**, then sign in with a subscription (Claude Pro/Max, ChatGPT, GitHub Copilot…) or paste an API key. Pi stores it in `~/.pi/agent/auth.json`, shared with the Pi CLI. A key exported in your shell profile also works.

For a service Pi does not list (Ollama, LM Studio, vLLM, a proxy, any OpenAI-compatible API), use **Custom endpoint…** next to it: a name, base URL, key and model ids. It is saved in Pi's `~/.pi/agent/models.json` (`%USERPROFILE%\.pi\agent\models.json` on Windows), shared with the Pi CLI. A key written there is plain text; enter `$NAME` to read an environment variable instead.

**On a phone or tablet.** Pi needs Node, which Obsidian mobile does not have, so there ICAP runs its own agent on Pi's model libraries, with ICAP's tools only. Open **Settings → ICAP Learning Agent → Model providers** and add an API key for Anthropic, OpenAI, Google Gemini, OpenRouter, DeepSeek, Mistral, Groq or xAI. Keys are kept in Obsidian's keychain on that device only: never in the vault, never synced, so each device gets its own. **Add endpoint…** connects Ollama or LM Studio on your network, a proxy, or any OpenAI- or Anthropic-compatible API. When saved, ICAP checks once whether the server allows the app to stream from it. If it doesn't, replies go through Obsidian and arrive whole: you see "waiting for the complete reply" instead of text appearing, and stopping only stops the wait (the request is still billed). Subscription logins, Bedrock and Vertex are desktop only. The model you choose on mobile is separate from the desktop's.

**What the agent may do.** Two settings under **Advanced** decide it.

- **Tools.** *ICAP and the vault (isolated)*, the default: the agent asks you questions, creates notes, and reads and changes files inside the vault. *Also shell and connectors (full)* adds a shell, your connectors (the MCP servers in Pi's `mcp.json`), files outside the vault, and your Pi skills and prompt templates.
- **Confirmation.** *Ask for each*, the default: every change shows its diff in the note first, and every shell command and connector call asks. *Accept edits in the vault*: changes inside the vault land at once and leave their diff in the block. *Skip all confirmations*: nothing asks; with the full tools that means anything on this computer, so ICAP shows a warning before turning it on.

Writes to Obsidian's or Pi's own folder always ask. The built-in edit and write tools keep original text files up to 5 MiB for a month in the plugin's folder. If a backup cannot be saved, you can review the change and explicitly apply it without a backup. An unattended edit in Skip all stops instead. Activity lists the changes.

**Your own Pi.** If you have [installed Pi](https://pi.dev) (1.5.0 or later), **Pi to run → Your own install** makes each task start your `pi` as its own process instead of the one inside the plugin. Your extensions then run in Pi itself, as they do in a terminal. Logins, models, MCP servers and sessions are the same files either way. ICAP finds Pi on your PATH, or at the path you give under **Pi location**; it does not install or update it. This is how to use Pi extensions. Your own Pi acts by its own rules: the two settings above do not apply to it, and ICAP records what it changes without reviewing it.

## Network, accounts and files outside the vault

- **Network.** Requests, with the parts of your notes and documents the agent reads, go only to the model provider you choose. ICAP has no server, no telemetry and no analytics. Visuals have no network access. With the full tools, your connectors contact their own services, and so do the extensions of your own Pi.
- **Accounts.** You need an account with a model provider, which bills you directly. ICAP needs no account.
- **Files outside the vault.** ICAP reads Pi's folder `~/.pi/agent/` (settings, credentials, extensions, skills) and writes there when you sign in, add a custom endpoint, change the model or trust a project, as the Pi CLI does. On first use it runs your login shell once to pick up missing environment variables such as provider keys. With the isolated tools the agent reads only the outside folders you allow and writes only inside the vault; with the full tools it has a shell. With **Your own install**, ICAP starts the `pi` program on your computer for each task and talks to it over a socket only your user account can open; nothing listens on the network.
- **On mobile.** Nothing outside the vault is read. API keys are in Obsidian's keychain on the device.
- **In the vault.** Settings and sessions live in `.obsidian/plugins/icap-agent/`; so does the document cache (`docs/`). The vault gets task notes and `Activity.base` only if you turn on *Record tasks as notes*.

## Troubleshooting and limitations

- **"No model has credentials":** log in under **Model providers**. A key added to `~/.zshrc` reaches Obsidian on its next launch; then press ↻.
- `main.js` is about 9 MB: Pi for the desktop and the model libraries the mobile agent uses; a phone loads only the latter.
- **Upgrading from 1.3 or earlier with "Your Pi setup":** if Pi 1.5.0 or later is installed, ICAP now runs it, and nothing changes. If not, ICAP keeps the built-in agent with the full tools and no confirmations, as before, but Pi extensions no longer load there; a notice says so once.
- **On mobile:** no Pi setup (your skills, extensions, MCP servers, `/compact`), no file or shell tools, no folders outside the vault. Each turn of a request block replays the conversation to the model, since sessions are not cached there. If iOS suspends Obsidian while a reply is coming in, the task pauses; open it again and press **continue**.
- Scanned PDFs without a text layer can't be read (no OCR).
- An explanation you haven't kept disappears when the plugin reloads.

## More

[DESIGN.md](DESIGN.md) (how it works) · [FORMAT.md](FORMAT.md) (what it writes into notes) · [CONTRIBUTING.md](CONTRIBUTING.md) · [MIT](LICENSE)
