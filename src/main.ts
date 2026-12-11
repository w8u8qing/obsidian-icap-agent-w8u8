import { MarkdownRenderChild, MarkdownView, Menu, Modal, Notice, Platform, Plugin, Setting, TFile, TFolder, getLanguage, requestUrl, type Editor, type MarkdownFileInfo } from "obsidian";
import { ACTIVITY_VIEW, ActivityBasesView } from "./activity/view.svelte";
import { guideNote } from "./guide/guide";
import { installVideoClipButtons } from "./video/capture";
import { ClipQuestionModal } from "./video/clip-modal";
import { L, setLocale } from "./i18n";
import { mount, unmount } from "svelte";
import { ASK_LANG, LEGACY_ASK_LANG, parseAskSource } from "./dsl/blocks";
import { selectionMark } from "./editor/selection-mark";
import { freshField } from "./editor/fresh";
import { recordComments } from "./editor/record-comments";
import { openQuizSourceLink } from "./runtime/quiz-navigation";
import { LearningRuntime, cmOf, type PersistedRuntime } from "./runtime/runtime";
import { DEFAULT_SETTINGS, IcapSettingTab, type IcapSettings } from "./settings/settings";
import type { AgentBackend } from "./agent/backend";
import { UiHost } from "./genui/host";
import { RulesModal, VAULT_RULES } from "./settings/rules-modal";
import AskView from "./ui/AskView.svelte";
import Ledger from "./ui/Ledger.svelte";
import LedgerMark from "./ui/LedgerMark.svelte";

interface StoredData extends Partial<PersistedRuntime> {
	settings?: Partial<IcapSettings>;
}

class SvelteChild extends MarkdownRenderChild {
	private instance: Record<string, unknown> | null = null;
	constructor(
		el: HTMLElement,
		private make: (target: HTMLElement) => Record<string, unknown>,
	) {
		super(el);
	}
	onload() {
		this.instance = this.make(this.containerEl);
	}
	onunload() {
		if (this.instance) void unmount(this.instance);
		this.instance = null;
	}
}

export default class IcapPlugin extends Plugin {
	settings: IcapSettings = { ...DEFAULT_SETTINGS };
	runtime!: LearningRuntime;
	/** The agent below the runtime (agent/backend.ts). */
	backend!: AgentBackend;
	private mounted: Record<string, unknown>[] = [];
	readonly subtitleJobs = new Map<TFile, Promise<void>>();
	private comparisonJobs = new Map<TFile, Promise<void>>();
	private subtitleShutdown = new AbortController();

	async onload() {
		setLocale(this.language());
		const data = ((await this.loadData()) ?? (await this.legacyData()) ?? {}) as StoredData;
		const stored = (data.settings ?? {}) as Partial<IcapSettings> & { ink?: string; agentConfig?: "mine" | "isolated" };
		// Earlier versions let only the ink follow the theme accent; that choice now means the theme's look.
		if (!stored.style && stored.ink === "accent") stored.style = "theme";
		delete stored.ink;
		// Before "record tasks as notes" was a choice, a vault got task notes unasked: one that has them keeps them.
		if (!stored.taskNotes) stored.taskNotes = stored.activityBaseMade ? "on" : "off";
		// Before 1.4 one setting chose the agent's setup; it is now a tool scope and a confirmation mode
		// (agent/permissions.ts). "ICAP only" was read-only with every edit proposed: isolated, asking.
		// "Your Pi setup" ran the learner's whole Pi with nothing asked: full, skipping confirmations, so
		// nothing changes under them; which Pi runs it is decided on a desktop (choosePi). The old key
		// stays in the data: an earlier version of the plugin still reads it.
		if (stored.agentConfig && !stored.toolScope) {
			const whole = stored.agentConfig === "mine";
			stored.toolScope = whole ? "full" : "isolated";
			stored.confirm = whole ? "skip" : "ask";
			if (whole) stored.piChoice = "pending";
		}
		this.settings = { ...DEFAULT_SETTINGS, ...stored };
		this.backend = await this.chooseBackend();
		this.runtime = new LearningRuntime(this);
		this.runtime.load(data);
		this.applyStyle();

		const rt = this.runtime;
		this.registerObsidianProtocolHandler("icap-quiz-source", (params) => openQuizSourceLink(this.app, params));
		if (!Platform.isMobile) installVideoClipButtons(this, (clip) => new ClipQuestionModal(this, clip).open());

		// Editor: transient glosses + the selection mark.
		this.registerEditorExtension([
			rt.field,
			freshField,
			recordComments,
			selectionMark({
				enabled: () => this.settings.selectionMark,
				explain: (view) => rt.explainFromView(view),
				check: (view) => rt.checkFromView(view),
			}),
		]);

		// Markdown DSL: Interactive Blocks.
		// LEGACY_ASK_LANG: blocks in notes written before the rename keep working; rewriting one upgrades its fence.
		for (const lang of [ASK_LANG, LEGACY_ASK_LANG]) this.registerMarkdownCodeBlockProcessor(lang, (source, el, ctx) => {
			const src = parseAskSource(source);
			el.addClass("icap-ask-host");
			ctx.addChild(
				new SvelteChild(el, (target) =>
					mount(AskView, {
						target,
						props: {
							block: rt.blocks.get(src.id) ?? rt.adoptAuthored(src, ctx.sourcePath) ?? rt.adoptSession(src, ctx.sourcePath),
							id: src.id,
							title: src.body.split("\n")[0] ?? "",
							rt,
							sourcePath: ctx.sourcePath,
							host: el,
						},
					}),
				),
			);
		});

		// Interactive visuals (```icap-ui) in notes, replies and kept records: sandboxed frames whose
		// icap.ask continues the conversation they appear in.
		new UiHost(this, {
			followUp: (blockId, text) => rt.visualFollowUp(blockId, text),
			requestBelow: (path, line, text) => rt.requestBelow(path, line, text),
		}).register();

		this.registerHoverLinkSource("icap-agent", { display: "ICAP Learning Agent", defaultMod: true });

		// Activity: a mark in the status bar that unfolds into the ledger. Mobile has no status bar: a ribbon
		// button (and the command) open it there.
		if (Platform.isMobile) this.addRibbonIcon("activity", L("Show activity", "显示活动"), () => void rt.showActivity());
		else {
			const bar = this.addStatusBarItem();
			bar.addClass("icap-statusbar");
			this.mounted.push(mount(LedgerMark, { target: bar, props: { rt } }));
		}
		const ledgerHost = document.body.createDiv({ cls: "icap-ledger-host" });
		this.register(() => ledgerHost.remove());
		this.mounted.push(mount(Ledger, { target: ledgerHost, props: { rt } }));

		// The activity as a Bases view type: Activity.base opens on it; its table views stay for when the plugin is gone.
		// Obsidian does not unload a plugin's open Bases views when the plugin is disabled: take them down here.
		const activityViews = new Set<ActivityBasesView>();
		this.register(() => {
			for (const v of activityViews) v.unload();
			activityViews.clear();
		});
		this.registerBasesView(ACTIVITY_VIEW, {
			name: L("Activity", "活动"),
			icon: "activity",
			factory: (controller, el) => {
				const view = new ActivityBasesView(controller, el, { taskOf: (id) => rt.taskNotes.taskOf(id), openTask: (id, source, request, from) => rt.openTask(id, source, request, from) });
				activityViews.add(view);
				view.register(() => activityViews.delete(view));
				return view;
			},
		});

		this.registerCommands();
		// First install: the guide is the first thing the learner sees — a note to learn in, not a welcome page.
		this.app.workspace.onLayoutReady(() => {
			void this.firstRun();
			void this.choosePi();
			// The originals kept before the agent's tools changed a file, older than a month.
			rt.pruneBackups();
			// Task notes: what was running when Obsidian closed, and the one-time move of earlier activity into notes.
			void rt.startTaskNotes();
			// Pi sessions of request blocks that were kept or cleared elsewhere (another device, a crash).
			rt.pruneSessions();
			// What the learner's agent changes in the vault is recorded (after load: startup fires "create" for every file).
			this.registerEvent(this.app.vault.on("create", (f) => rt.onVaultChange("created", f)));
			this.registerEvent(this.app.vault.on("modify", (f) => rt.onVaultChange("edited", f)));
			this.registerEvent(this.app.vault.on("delete", (f) => rt.onVaultChange("deleted", f)));
			this.registerEvent(this.app.vault.on("rename", (f, old) => rt.onVaultChange("edited", f, old)));
			// A renamed note takes its blocks and tasks with it.
			this.registerEvent(this.app.vault.on("rename", (f, old) => rt.onRename(f, old)));
			// Documents (PDF, EPUB, DOCX) are prepared ahead of time into the plugin's docs/ folder, when that is on.
			this.registerEvent(this.app.vault.on("create", (f) => rt.onDocumentChange(f)));
			this.registerEvent(this.app.vault.on("modify", (f) => rt.onDocumentChange(f)));
			window.setTimeout(() => rt.prepareDocuments(), 5000);
		});
		this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, info) => this.editorMenu(menu, editor, info)));
		// A folder's menu: a session note in that folder.
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (Platform.isWin && !Platform.isMobile && file instanceof TFile && file.extension.toLowerCase() === "mp4") {
					menu.addItem((item) => item.setTitle(this.subtitleJobs.has(file) ? L("Generating subtitles…", "正在生成字幕…") : L("Generate course subtitles", "生成课程字幕"))
						.setIcon("captions").setDisabled(this.subtitleJobs.has(file))
						.onClick(() => { void this.generateSubtitles(file).catch(() => {}); }));
					menu.addItem((item) => item.setTitle(L("Transcribe a model comparison copy", "生成模型对照字幕"))
						.setIcon("copy").setDisabled(this.comparisonJobs.has(file))
						.onClick(() => { void this.generateSubtitles(file, true).catch(() => {}); }));
				}
				if (!(file instanceof TFolder)) return;
				menu.addItem((item) =>
					item
						.setTitle(L("New session note here", "在这里新建会话笔记"))
						.setIcon("messages-square")
						.onClick(() => void this.runtime.newSession(file)),
				);
			}),
		);
		this.addSettingTab(new IcapSettingTab(this.app, this));
	}

	/**
	 * The one place a backend is chosen. Each sits behind a dynamic import evaluated only on its platform:
	 * the desktop one reaches Node (fs, child_process, Pi), which does not exist on mobile. Keyed on
	 * isMobile, so the desktop app's mobile emulation (app.emulateMobile) runs the mobile backend too.
	 */
	private async chooseBackend(): Promise<AgentBackend> {
		if (!Platform.isMobile) {
			const { DesktopBackend } = await import("./agent/desktop/desktop-backend");
			return new DesktopBackend(this.app, {
				pluginDir: () => this.pluginPath(),
				externalFolders: () => this.settings.externalFolders,
				pi: () => this.settings.desktopPi,
				piPath: () => this.settings.piPath,
			});
		}
		const { MobileBackend } = await import("./agent/mobile/mobile-backend");
		return new MobileBackend(this.app, { settings: () => this.settings, save: () => this.saveSettings(), requestUrl });
	}

	/**
	 * An install that ran the learner's whole Pi setup inside Obsidian (before 1.4): their extensions no
	 * longer load there, so with a Pi on this computer (1.5.0 or later) the tasks move to it and nothing
	 * changes for them. Without one they stay on the built-in Pi with everything else they had (the shell,
	 * the file tools, connectors, skills), and are told once what went and how to get it back. Decided on
	 * the first start on a desktop: a phone cannot look for Pi.
	 */
	private async choosePi() {
		if (this.settings.piChoice !== "pending" || Platform.isMobile) return;
		const found = (await this.backend.hasOwnInstall?.()) ?? false;
		this.settings.desktopPi = found ? "rpc" : "builtin";
		this.settings.piChoice = "";
		await this.saveSettings();
		if (found) return;
		new Notice(
			L(
				"ICAP Learning Agent: Pi extensions no longer run inside Obsidian. Your skills, prompt templates, connectors, shell and file tools work as before. To use your extensions again, install Pi (pi.dev) and choose Settings → ICAP Learning Agent → Pi to run → Your own install.",
				"ICAP Learning Agent：Pi 扩展不再在 Obsidian 里运行。你的 skills、提示模板、Connector、shell 和文件工具照常可用。要继续使用扩展，请安装 Pi（pi.dev），并在 设置 → ICAP Learning Agent → 运行哪个 Pi 里选择“你自己安装的”。",
			),
			0,
		);
	}

	private async firstRun() {
		if (this.settings.guideCreated) return;
		this.settings.guideCreated = true;
		await this.saveSettings();
		await this.openGuide();
	}

	/** Obsidian's interface language ("en", "zh", "zh-TW"…). */
	private language(): string {
		return getLanguage();
	}

	/** A transcription belongs to the video and keeps running when its question window closes. */
	generateSubtitles(file: TFile, comparison = false): Promise<void> {
		const jobs = comparison ? this.comparisonJobs : this.subtitleJobs;
		const existing = jobs.get(file);
		if (existing) return existing;
		const signal = this.subtitleShutdown.signal;
		const options = { engine: this.settings.subtitleEngine, modelDirectory: this.settings.subtitleModels, comparison };
		const job = (async () => {
			const base = this.vaultPath();
			if (!base) throw new Error(L("A local vault is required.", "转写需要本地知识库。"));
			const { transcribeVideo, getAsrDirectory } = await import("./agent/desktop/local-transcription");
			signal.throwIfAborted();
			const path = await transcribeVideo(`${base}/${file.path}`, getAsrDirectory(), signal, () => {
				new Notice(L(`Generating subtitles locally: ${file.name}. You can keep watching.`, `开始在本机转写《${file.name}》，你可以继续看课。`));
			}, options);
			if (!signal.aborted) new Notice(L(`Subtitles ready: ${path}`, `字幕已就绪：${path}`));
		})().catch((error: unknown) => {
			if (!signal.aborted) new Notice(L("Subtitle generation failed: ", "生成字幕失败：") + (error instanceof Error ? error.message : String(error)), 10000);
			throw error;
		}).finally(() => jobs.delete(file));
		jobs.set(file, job);
		return job;
	}

	/** The vault's folder on disk. */
	vaultPath(): string | undefined {
		return (this.app.vault.adapter as unknown as { getBasePath?: () => string }).getBasePath?.();
	}

	/** This plugin's folder on disk (its data, main.js, and request blocks' Pi sessions). */
	pluginPath(): string | undefined {
		const base = this.vaultPath();
		if (!base) return undefined;
		return `${base}/${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}`;
	}

	/** Open the guide note; recreate it if it was deleted. */
	async openGuide() {
		const g = guideNote(this.language(), Platform.isMacOS);
		let file = this.app.vault.getAbstractFileByPath(g.path);
		if (!(file instanceof TFile)) {
			this.runtime.forgetBlocks(g.blockIds);
			try {
				file = await this.app.vault.create(g.path, g.content);
			} catch (e) {
				return void new Notice(L("Could not create the guide: ", "无法创建指南：") + `${e instanceof Error ? e.message : String(e)}`);
			}
		}
		if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file);
	}

	onunload() {
		this.subtitleShutdown.abort();
		this.runtime?.dispose();
		// After the runtime stopped its tasks: the learner's own Pi processes, the local socket, temporary files.
		this.backend?.dispose?.();
		for (const m of this.mounted) void unmount(m);
		this.mounted = [];
		document.body.removeClass("icap-style-theme");
		document.querySelectorAll(".icap-veiled").forEach((e) => e.classList.remove("icap-veiled"));
	}

	async saveSettings() {
		// The `/` catalog depends on the agent setup.
		this.runtime.invalidateCatalog();
		await this.saveState();
	}

	async saveState() {
		const data: StoredData = { settings: this.settings, ...this.runtime.snapshot() };
		await this.saveData(data);
	}

	applyStyle() {
		document.body.toggleClass("icap-style-theme", this.settings.style === "theme");
	}

	/**
	 * The plugin was renamed ICPA → ICAP, and its id with it (icpa-agent → icap-agent), so Obsidian gives
	 * it a fresh folder. On the first start under the new id, carry over the old folder's settings,
	 * activity and Pi sessions. The old folder is left untouched.
	 */
	private async legacyData(): Promise<StoredData | null> {
		const adapter = this.app.vault.adapter;
		const old = `${this.app.vault.configDir}/plugins/icpa-agent`;
		const dir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
		try {
			if (!(await adapter.exists(`${old}/data.json`))) return null;
			const data = JSON.parse(await adapter.read(`${old}/data.json`)) as StoredData;
			if (await adapter.exists(`${old}/sessions`)) {
				if (!(await adapter.exists(`${dir}/sessions`))) await adapter.mkdir(`${dir}/sessions`);
				for (const f of (await adapter.list(`${old}/sessions`)).files) {
					const to = `${dir}/sessions/${f.split("/").pop()}`;
					if (!(await adapter.exists(to))) await adapter.copy(f, to);
				}
			}
			await this.saveData(data);
			new Notice(
				L(
					`ICAP Learning Agent: settings and activity carried over from the earlier “icpa-agent” install. You can turn that one off and delete ${old}.`,
					`ICAP Learning Agent：已从旧的“icpa-agent”安装中迁移设置和活动记录。可以停用旧插件并删除 ${old}。`,
				),
				12000,
			);
			return data;
		} catch {
			return null;
		}
	}

	/** An editor command (so it can sit in the mobile toolbar): available in a note's editor. */
	private withEditor(fn: (editor: Editor, file: TFile) => void) {
		return (checking: boolean, editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => {
			const file = ctx.file;
			if (!file || !cmOf(editor)) return false;
			if (!checking) fn(editor, file);
			return true;
		};
	}

	private registerCommands() {
		const rt = this.runtime;
		this.addCommand({
			id: "ask-agent",
			icon: "message-circle-question",
			name: L("Ask the agent here", "在这里向 Agent 提问"),
			editorCheckCallback: this.withEditor((e, f) => void rt.request(e, f)),
		});
		this.addCommand({
			id: "new-session",
			icon: "messages-square",
			name: L("New session note", "新建会话笔记"),
			callback: () => void rt.newSession(),
		});
		this.addCommand({
			id: "explain-selection",
			icon: "lightbulb",
			name: L("Explain selection in context", "在上下文中解释选中内容"),
			editorCheckCallback: this.withEditor((e, f) => rt.explain(e, f)),
		});
		this.addCommand({
			id: "recall-from-memory",
			icon: "brain",
			name: L("Recall from memory (this section)", "凭记忆复述（本节）"),
			editorCheckCallback: this.withEditor((e, f) => void rt.recall(e, f)),
		});
		this.addCommand({
			id: "check-my-words",
			icon: "spell-check",
			name: L("Check what I wrote (selection or paragraph)", "检查我写的内容（选中内容或段落）"),
			editorCheckCallback: this.withEditor((e, f) => void rt.checkWriting(e, f)),
		});
		this.addCommand({
			id: "quiz-selection",
			icon: "text-select",
			name: L("Check my understanding of the selection", "检验我对选区的理解"),
			editorCheckCallback: this.withEditor((e, f) => void rt.quiz(e, f, "selection")),
		});
		this.addCommand({
			id: "quiz-section",
			icon: "list-checks",
			name: L("Check my understanding of this section", "检验我对本节的理解"),
			editorCheckCallback: this.withEditor((e, f) => void rt.quiz(e, f, "section")),
		});
		this.addCommand({
			id: "quiz-note",
			icon: "clipboard-check",
			name: L("Check my understanding of this note", "检验我对整篇笔记的理解"),
			editorCheckCallback: this.withEditor((e, f) => void rt.quiz(e, f, "note")),
		});
		this.addCommand({
			id: "quiz-mistakes",
			icon: "rotate-ccw",
			name: L("Review missed quiz questions in this note", "复习本篇笔记的错题"),
			editorCheckCallback: this.withEditor((e, f) => void rt.quiz(e, f, "mistakes")),
		});
		this.addCommand({
			id: "concept-note",
			icon: "file-plus-2",
			name: L("Create a concept note from selection", "用选中内容新建概念笔记"),
			editorCheckCallback: this.withEditor((e, f) => {
				const s = e.getSelection().trim();
				if (!s) return void new Notice(L("Select the concept first.", "请先选中一个概念。"));
				void rt.noteTask("concept", f, s, e);
			}),
		});
		this.addCommand({
			id: "collect-concepts",
			icon: "files",
			name: L("Collect key concepts of this note into notes", "把本笔记的关键概念整理成笔记"),
			editorCheckCallback: this.withEditor((e, f) => void rt.noteTask("collect", f, "", e)),
		});
		this.addCommand({
			id: "compare-concepts",
			icon: "columns-2",
			name: L("Write a comparison note…", "写一篇对比笔记…"),
			editorCheckCallback: this.withEditor((e, f) => {
				new CompareModal(this, e.getSelection().trim(), (v) => void rt.noteTask("compare", f, v, e)).open();
			}),
		});
		this.addCommand({
			id: "focus-interaction",
			icon: "corner-down-right",
			name: L("Move into the nearest explanation or question", "进入最近的解释或问题"),
			editorCallback: (_e, info) => {
				if (info instanceof MarkdownView) rt.focusNearestInteraction(info);
			},
		});
		this.addCommand({
			id: "show-activity",
			icon: "activity",
			name: L("Show activity", "显示活动"),
			callback: () => void rt.showActivity(),
		});
		this.addCommand({
			id: "rebuild-task-notes",
			icon: "list-restart",
			name: L("Rebuild task notes from recent activity", "从最近的活动重建任务笔记"),
			callback: () => void rt.rebuildTaskNotes(),
		});
		this.addCommand({
			id: "open-guide",
			icon: "book-open",
			name: L("Open the guide", "打开指南"),
			callback: () => void this.openGuide(),
		});
		this.addCommand({
			id: "vault-conventions",
			icon: "scroll-text",
			name: L("This vault's conventions (AGENTS.md)", "这个库的约定（AGENTS.md）"),
			callback: () => void this.openVaultRules(),
		});
	}

	/** Open the vault's AGENTS.md, or set it up when there is none. */
	async openVaultRules() {
		const f = this.app.vault.getAbstractFileByPath(VAULT_RULES);
		if (f instanceof TFile) await this.app.workspace.getLeaf("tab").openFile(f);
		else new RulesModal(this.app, () => undefined).open();
	}

	private editorMenu(menu: Menu, editor: Editor, info: MarkdownView | MarkdownFileInfo) {
		const file = info.file;
		if (!file || !cmOf(editor)) return;
		const rt = this.runtime;
		const hasSel = editor.somethingSelected();
		menu.addSeparator();
		if (hasSel) {
			menu.addItem((i) => i.setTitle(L("Explain in context", "在上下文中解释")).setIcon("book-open").onClick(() => rt.explain(editor, file)));
			menu.addItem((i) => i.setTitle(L("Check what I wrote", "检查我写的内容")).setIcon("pen-line").onClick(() => void rt.checkWriting(editor, file)));
			menu.addItem((i) => i.setTitle(L("Create a concept note", "新建概念笔记")).setIcon("file-plus").onClick(() => void rt.noteTask("concept", file, editor.getSelection(), editor)));
		}
		menu.addItem((i) => i.setTitle(L("Ask the agent here", "在这里向 Agent 提问")).setIcon("message-square-text").onClick(() => void rt.request(editor, file)));
		menu.addItem((i) => i.setTitle(L("Recall from memory", "凭记忆复述")).setIcon("brain").onClick(() => void rt.recall(editor, file)));
		const quizLabel = hasSel ? L("Quiz me on the selection", "按选区出题") : L("Quiz me on this section", "按本节出题");
		menu.addItem((i) => i.setTitle(quizLabel).setIcon("list-checks").onClick(() => void rt.quiz(editor, file, hasSel ? "selection" : "section")));
	}
}

class CompareModal extends Modal {
	constructor(
		plugin: IcapPlugin,
		private initial: string,
		private done: (v: string) => void,
	) {
		super(plugin.app);
	}
	onOpen() {
		this.setTitle(L("Compare concepts", "对比概念"));
		let a = this.initial;
		let b = "";
		const submit = () => {
			if (!a.trim() || !b.trim()) return;
			this.close();
			this.done(`${a.trim()} vs. ${b.trim()}`);
		};
		new Setting(this.contentEl).setName(L("This", "这个")).addText((t) => t.setValue(a).onChange((v) => (a = v)));
		new Setting(this.contentEl).setName(L("With", "和")).addText((t) => {
			t.setPlaceholder(L("e.g. garbage collection", "例如：垃圾回收")).onChange((v) => (b = v));
			t.inputEl.addEventListener("keydown", (e) => e.key === "Enter" && submit());
			window.setTimeout(() => t.inputEl.focus(), 30);
		});
		new Setting(this.contentEl).addButton((btn) => btn.setButtonText(L("Write comparison", "写对比笔记")).setCta().onClick(submit));
	}
	onClose() {
		this.contentEl.empty();
	}
}
