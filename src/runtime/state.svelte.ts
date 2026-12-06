import type { AgentImage, AgentPhase, BlockSession } from "../agent/backend";
import type { RunUsage } from "../agent/usage";
import type { QuizSourceAnchor } from "./quiz-sources";
import type { GlossMode } from "../agent/prompts";

/* ───────────────────────── Activity: tasks ───────────────────────── */

export type TaskStatus = "processing" | "waiting" | "completed" | "failed" | "cancelled";
export type TaskKind = "explain" | "recall" | "check" | "quiz" | "note" | "request" | "read";

export interface Artifact {
	kind: "gloss" | "created" | "edited" | "deleted" | "kept" | "feedback";
	path: string;
	label: string;
}

/** One tool call of the task's agent, for the activity's expandable steps (never shown in the note). */
export interface Step {
	tool: string;
	detail: string;
	/** When the call started and ended (ms); `end` is absent while it runs, and on steps from before 1.2. */
	at?: number;
	end?: number;
	/** The tool call's id, to match its end when calls run side by side. */
	id?: string;
	/** It failed. */
	error?: true;
	/** The start of what it returned, on one line; when it failed, its message whole, with its lines. */
	out?: string;
}

export interface PhaseMark {
	phase: AgentPhase;
	at: number;
}
const MAX_PHASES = 400;

/** Steps kept per task; the earliest ones go first. */
export const MAX_STEPS = 40;

export interface TaskRecord {
	id: string;
	kind: TaskKind;
	title: string;
	notePath: string;
	status: TaskStatus;
	outcome: string;
	artifacts: Artifact[];
	error: string | null;
	createdAt: number;
	endedAt: number | null;
	blockId: string | null;
	glossId: string | null;
	interrupted?: boolean;
	steps?: Step[];
	/** Steps dropped because the task made more than MAX_STEPS tool calls. */
	stepsDropped?: number;
	/** Tokens and price of the task's runs so far (every round of a request block). */
	usage?: RunUsage;
	/** The model of the latest run, `provider/id`. */
	model?: string;
	/** The files this run of the task touched (a request block: its latest round). */
	round?: Artifact[];
	/** How full the model's context was after the latest reply. */
	context?: ContextUse;
}

/** How much of a model's context a conversation fills: tokens, and the model's window. */
export interface ContextUse {
	used: number;
	window: number;
}

export class Task {
	id: string;
	kind: TaskKind;
	title: string;
	notePath: string;
	createdAt: number;
	blockId: string | null = null;
	glossId: string | null = null;
	status = $state<TaskStatus>("processing");
	phase = $state<AgentPhase>("starting");
	outcome = $state("");
	artifacts = $state<Artifact[]>([]);
	steps = $state<Step[]>([]);
	stepsDropped = $state(0);
	/** When the agent's phase changed, in order: where this run's time went. This device only, never kept. */
	phases = $state.raw<PhaseMark[]>([]);
	/** Tokens and price so far; null until a model has answered (agent/usage.ts). */
	usage = $state<RunUsage | null>(null);
	/** The model that answered last, `provider/id`; null until one has. */
	model = $state<string | null>(null);
	/**
	 * The files this run touched. A request block starts a task for each round and carries the earlier
	 * rounds' files over in `artifacts`; these are the latest round's only.
	 */
	round = $state<Artifact[]>([]);
	/** How full the model's context was after the latest reply; null when the model's window is not known. */
	context = $state<ContextUse | null>(null);
	error = $state<string | null>(null);
	/** What the learner's extensions threw during this run (`extension: message`), shown while it runs. Not kept. */
	extensionErrors = $state<string[]>([]);
	endedAt = $state<number | null>(null);
	/** Was live when Obsidian (or the plugin) closed. */
	interrupted = false;
	cancel: (() => void) | null = null;
	retry: (() => void) | null = null;
	/** Hands the running agent a message between its tool calls (AgentRun.steer); null when no run can take one. */
	steer = $state.raw<((text: string, images?: AgentImage[]) => boolean) | null>(null);
	/** Tool calls of this task's agent now running, and when the last one ended (file-change attribution). */
	toolsRunning = 0;
	toolEndedAt = 0;

	constructor(id: string, kind: TaskKind, title: string, notePath: string, createdAt = Date.now()) {
		this.id = id;
		this.kind = kind;
		this.title = title;
		this.notePath = notePath;
		this.createdAt = createdAt;
	}

	get active() {
		return this.status === "processing" || this.status === "waiting";
	}

	addStep(tool: string, detail: string, at = Date.now(), id?: string) {
		const next = [...this.steps, { tool, detail, at, ...(id ? { id } : {}) }];
		const over = next.length - MAX_STEPS;
		if (over > 0) this.stepsDropped += over;
		this.steps = over > 0 ? next.slice(over) : next;
	}

	setPhase(phase: AgentPhase, at = Date.now()) {
		this.phase = phase;
		if (this.phases.at(-1)?.phase === phase) return;
		const next = [...this.phases, { phase, at }];
		this.phases = next.length > MAX_PHASES ? next.slice(next.length - MAX_PHASES) : next;
	}

	/** The earliest step still running has ended (tool calls end in the order they started, or near enough). */
	endStep(at = Date.now(), result?: { id?: string; error: boolean; preview: string }) {
		const open = (s: Step) => s.at !== undefined && s.end === undefined;
		let i = result?.id ? this.steps.findIndex((s) => open(s) && s.id === result.id) : -1;
		if (i < 0) i = this.steps.findIndex(open);
		if (i < 0) return;
		const next = [...this.steps];
		const { id: _id, ...done } = next[i];
		next[i] = { ...done, end: at, ...(result?.error ? { error: true as const } : {}), ...(result?.preview ? { out: result.preview } : {}) };
		this.steps = next;
	}

	end(status: Exclude<TaskStatus, "processing" | "waiting">, outcome?: string, error?: string) {
		this.status = status;
		if (outcome !== undefined) this.outcome = outcome;
		if (error !== undefined) this.error = error;
		this.endedAt = Date.now();
		this.cancel = null;
		this.steer = null;
	}

	toJSON(): TaskRecord {
		return {
			id: this.id,
			kind: this.kind,
			title: this.title,
			notePath: this.notePath,
			status: this.status,
			outcome: this.outcome,
			artifacts: $state.snapshot(this.artifacts),
			error: this.error,
			createdAt: this.createdAt,
			endedAt: this.endedAt,
			blockId: this.blockId,
			glossId: this.glossId,
			interrupted: this.interrupted || undefined,
			...(this.steps.length ? { steps: $state.snapshot(this.steps) } : {}),
			...(this.stepsDropped ? { stepsDropped: this.stepsDropped } : {}),
			...(this.usage ? { usage: $state.snapshot(this.usage) } : {}),
			...(this.model ? { model: this.model } : {}),
			...(this.round.length ? { round: $state.snapshot(this.round) } : {}),
			...(this.context ? { context: { ...this.context } } : {}),
		};
	}

	static from(r: TaskRecord): Task {
		const t = new Task(r.id, r.kind, r.title, r.notePath, r.createdAt);
		// A task that was live when Obsidian closed cannot still be running.
		const live = r.status === "processing" || r.status === "waiting";
		t.status = live ? "cancelled" : r.status;
		t.interrupted = live || !!r.interrupted;
		t.outcome = r.outcome === "Interrupted when Obsidian closed" ? "" : r.outcome;
		t.artifacts = r.artifacts ?? [];
		t.steps = r.steps ?? [];
		t.stepsDropped = r.stepsDropped ?? 0;
		t.usage = r.usage ?? null;
		t.model = r.model ?? null;
		t.round = r.round ?? [];
		t.context = r.context ?? null;
		t.error = r.error;
		t.endedAt = r.endedAt ?? r.createdAt;
		t.blockId = r.blockId;
		t.glossId = r.glossId;
		return t;
	}
}

export class Ledger {
	tasks = $state<Task[]>([]);
	open = $state(false);

	get active() {
		return this.tasks.filter((t) => t.active);
	}
	get waiting() {
		return this.tasks.filter((t) => t.status === "waiting");
	}

	add(task: Task) {
		this.tasks = [task, ...this.tasks].slice(0, 80);
		return task;
	}

	get(id: string) {
		return this.tasks.find((t) => t.id === id);
	}

	remove(id: string) {
		this.tasks = this.tasks.filter((t) => t.id !== id);
	}

	clearFinished() {
		this.tasks = this.tasks.filter((t) => t.active);
	}
}

/* ───────────────────────── Explanation: glosses ───────────────────────── */

export interface GlossSection {
	id: string;
	mode: GlossMode;
	label: string;
	text: string;
	sources: string[];
	status: "streaming" | "done" | "failed" | "cancelled";
	error?: string;
	taskId: string | null;
}

export class Gloss {
	id: string;
	notePath: string;
	selection: string;
	/** Last known anchor/term offsets, used to re-attach the gloss when the note is reopened. */
	anchor: number;
	termFrom: number;
	termTo: number;
	sections = $state<GlossSection[]>([]);
	state = $state<"open" | "kept" | "dismissed">("open");
	collapsed = $state(false);
	/** Focus request token: the widget focuses itself when this changes. */
	focusToken = $state(0);

	constructor(id: string, notePath: string, selection: string, anchor: number, termFrom: number, termTo: number) {
		this.id = id;
		this.notePath = notePath;
		this.selection = selection;
		this.anchor = anchor;
		this.termFrom = termFrom;
		this.termTo = termTo;
	}

	get term() {
		// The label is plain text: drop Markdown syntax the selection may carry (`code`, **bold**, [[link|alias]]).
		const s = this.selection
			.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
			.replace(/[`*_~=]+/g, "")
			.replace(/\s+/g, " ")
			.trim();
		return s.length > 48 ? s.slice(0, 46) + "…" : s;
	}

	get busy() {
		return this.sections.some((s) => s.status === "streaming");
	}

	get fullText() {
		return this.sections
			.filter((s) => s.status === "done" && s.text.trim())
			.map((s, i) => (i === 0 ? s.text.trim() : `**${s.label}.** ${s.text.trim()}`))
			.join("\n\n");
	}

	get sources() {
		return Array.from(new Set(this.sections.flatMap((s) => s.sources)));
	}
}

/* ───────────────────────── Interactive Blocks ───────────────────────── */

export type TurnKind = "single" | "multi" | "text" | "confirm" | "review";

export interface Answer {
	choices?: string[];
	text?: string;
	confirmed?: boolean;
}

export interface Turn {
	id: string;
	kind: TurnKind;
	question: string;
	/** Excerpts the agent cited for this question. */
	sourceIds?: string[];
	options?: { id: string; label: string }[];
	placeholder?: string;
	revise?: boolean;
	confirmLabel?: string;
	cancelLabel?: string;
	review?: {
		path: string;
		find: string;
		replace: string;
		summary: string;
		/** A change from the agent's edit or write tool: where `find` stood in the file the tool read (runtime/file-change.ts). */
		at?: number;
		/** The file does not exist yet: `replace` is all of it. */
		create?: boolean;
		/** The file is outside the vault (`path` is absolute): the backend writes it, the plugin cannot. */
		outside?: boolean;
		/** This review explicitly asks the learner to proceed without a recoverable backup. */
		withoutBackup?: boolean;
	};
	/** Plugin-authored turn (e.g. the opening recall prompt); not from the agent. */
	local?: boolean;
	/** For "check": the learner's text lives in the note above the block. */
	inNote?: boolean;
	/** The learner's final write-up, which is what gets kept in the note. */
	final?: boolean;
	/** Request block: one of the learner's own requests (the answer holds their words). */
	request?: boolean;
	/** Request block: the agent's reply to this request, once a later request follows it. */
	reply?: string;
	/** A dialog from one of the learner's own Pi extensions, not an ask_learner question. */
	dialog?: boolean;
	/**
	 * Request block: an ICAP runtime command (/model, /thinking, /compact). It changes how the
	 * block's agent runs; it is not part of the conversation and is not kept in the note.
	 */
	control?: boolean;
	/** Request block: the plugin's remark on this request (its images were not sent). Shown under it; not part of the conversation. */
	note?: string;
	answer?: Answer;
	feedback?: string;
	verdict?: "holds" | "partly" | "reconsider";
	draft?: string;
	draftChoices?: string[];
}

export type BlockKind = "recall" | "check" | "quiz" | "agent" | "request";
export type BlockPhase = "idle" | "preparing" | "thinking" | "waiting" | "completed" | "finalizing" | "failed" | "cancelled" | "interrupted";

export interface BlockRecord {
	id: string;
	kind: BlockKind;
	topic: string;
	notePath: string;
	taskId: string | null;
	instructions: string;
	turns: Turn[];
	phase: BlockPhase;
	summary: string;
	error: string | null;
	settled: "open" | "kept" | "cleared";
	createdAt: number;
	authored?: boolean;
	quizSource?: string;
	quizExcerpts?: QuizSourceAnchor[];
	/** Request block: the text that was selected when it was opened. */
	quote?: string;
	clip?: { source: string; excerpt: string; framePath: string };
	/** Request block: model / thinking for this block only (set with /model, /thinking). */
	model?: string;
	thinking?: string;
	/** Request block: the session that holds this conversation, as a cache (SessionCache, agent/backend.ts). */
	session?: BlockSession | null;
	/** Request block: how many Pi sessions this block has started (new ids for a fresh one). */
	sessionSeq?: number;
	/** Folded to its header line by the learner. */
	collapsed?: boolean;
	/** Request block: its record is written into the note as it goes (a session note; `record: live` in the fence). */
	live?: boolean;
	/** A live record: how many rounds are in the note already, and the conversation's first request. */
	recorded?: number;
	firstRequest?: string;
}

/** What the learner wrote while the agent was working: sent when the round ends, or handed to the agent at once. */
export interface Queued {
	id: string;
	text: string;
	/** "delivering": on its way to the working agent (steer); it becomes a request in the block when the agent reads it. */
	state: "queued" | "delivering";
	/** The message as it was handed to the agent. */
	sent?: string;
	/** Kept until delivery is acknowledged; the image bytes stay out of block state. */
	images?: { count: number; skipped: string[] };
}

export class AskBlock {
	id: string;
	kind: BlockKind;
	topic: string;
	notePath: string;
	createdAt: number;
	taskId: string | null = null;
	/** The task prompt, kept so an interrupted interaction can be resumed. */
	instructions = "";
	turns = $state<Turn[]>([]);
	phase = $state<BlockPhase>("idle");
	agentPhase = $state<AgentPhase | null>(null);
	summary = $state("");
	error = $state<string | null>(null);
	veiled = $state(false);
	/** Folded to its header line by the learner; kept across reloads. */
	collapsed = $state(false);
	settled = $state<"open" | "kept" | "cleared">("open");
	/** Written by a person into the note (not inserted by the runtime): clearing resets it instead of removing it. */
	authored = false;
	/** Where the initial quiz material came from in the note at the time of the command. */
	quizSource = $state("");
	quizExcerpts = $state<QuizSourceAnchor[]>([]);
	/** Request block: the text that was selected when it was opened. */
	quote = "";
	clip?: BlockRecord["clip"];
	/** Request block: model / thinking for this block only; empty = the plugin's settings. */
	model = $state("");
	thinking = $state("");
	/** Request block: the Pi session that covers this conversation so far, if one can be resumed. */
	session: BlockSession | null = null;
	sessionSeq = 0;
	/** Resolves the agent's pending ask_learner call; not persisted. */
	resolver: ((answer: Record<string, unknown>) => void) | null = null;
	/** Resolves a pending dialog from one of the learner's extensions; not persisted. */
	dialogResolver: ((answer: Answer | undefined) => void) | null = null;
	/**
	 * What the learner allowed "always in this block" when the built-in agent asked (runtime: permit):
	 * "shell", or `connector:<tool>`. It lasts as long as the block is open; not persisted, never a setting.
	 */
	allowed = new Set<string>();
	/**
	 * Request block: what the learner wrote while the agent was working. Runtime state: an entry becomes
	 * a request (a turn, part of the conversation and of the record) only when it is sent. Not persisted.
	 */
	queue = $state<Queued[]>([]);
	/**
	 * Request block: the record is written into the note as it goes (FORMAT.md 7, a session note). The
	 * `[!request]` callout above the fence then holds the finished rounds, and `turns` only the one in progress.
	 */
	live = false;
	/** A live record: how many rounds are in the note already. */
	recorded = $state(0);
	/** A live record: the conversation's first request (the task note's name). */
	firstRequest = "";
	/**
	 * A live record: the plugin's remark on the round just written into the note (its images were not
	 * sent). The round's turns, which carried it, have left the block. Runtime state.
	 */
	remark = $state("");
	/** A new session: the link to the note it was started from, put in its first request (not part of the note's name). */
	prefill = "";

	constructor(id: string, kind: BlockKind, topic: string, notePath: string, createdAt = Date.now()) {
		this.id = id;
		this.kind = kind;
		this.topic = topic;
		this.notePath = notePath;
		this.createdAt = createdAt;
	}

	get current(): Turn | undefined {
		return this.turns[this.turns.length - 1];
	}

	/** Request block: how many requests the conversation has had (the rounds in the note's record included). */
	get roundCount(): number {
		return this.recorded + this.turns.filter((t) => t.request && !t.control && t.answer).length;
	}

	/** Request block: the conversation's first request, in the learner's words. */
	get openingRequest(): string {
		return this.firstRequest || (this.turns.find((t) => t.request && !t.control)?.answer?.text?.trim() ?? "");
	}

	get awaiting(): Turn | undefined {
		const t = this.current;
		return t && !t.answer && (this.phase === "waiting" || this.phase === "idle" || this.phase === "interrupted" || this.phase === "finalizing") ? t : undefined;
	}

	toJSON(): BlockRecord {
		return {
			id: this.id,
			kind: this.kind,
			topic: this.topic,
			notePath: this.notePath,
			taskId: this.taskId,
			instructions: this.instructions,
			turns: $state.snapshot(this.turns),
			phase: this.phase,
			summary: this.summary,
			error: this.error,
			settled: this.settled,
			createdAt: this.createdAt,
			...(this.authored ? { authored: true } : {}),
			...(this.quizSource ? { quizSource: this.quizSource } : {}),
			...(this.quizExcerpts.length ? { quizExcerpts: $state.snapshot(this.quizExcerpts) } : {}),
			...(this.quote ? { quote: this.quote } : {}),
			...(this.clip ? { clip: this.clip } : {}),
			...(this.model ? { model: this.model } : {}),
			...(this.thinking ? { thinking: this.thinking } : {}),
			...(this.session ? { session: { ...this.session } } : {}),
			...(this.sessionSeq ? { sessionSeq: this.sessionSeq } : {}),
			...(this.collapsed ? { collapsed: true } : {}),
			...(this.live ? { live: true } : {}),
			...(this.recorded ? { recorded: this.recorded } : {}),
			...(this.firstRequest ? { firstRequest: this.firstRequest } : {}),
		};
	}

	static from(r: BlockRecord): AskBlock {
		const b = new AskBlock(r.id, r.kind, r.topic, r.notePath, r.createdAt);
		b.taskId = r.taskId;
		b.instructions = r.instructions ?? "";
		b.authored = !!r.authored;
		b.quizSource = r.quizSource ?? "";
		b.quizExcerpts = r.quizExcerpts ?? [];
		b.quote = r.quote ?? "";
		b.clip = r.clip;
		b.model = r.model ?? "";
		b.thinking = r.thinking ?? "";
		b.session = r.session ?? null;
		b.sessionSeq = r.sessionSeq ?? 0;
		b.collapsed = !!r.collapsed;
		b.live = !!r.live;
		b.recorded = r.recorded ?? 0;
		b.firstRequest = r.firstRequest ?? "";
		// A dialog from an extension belongs to the Pi process that asked; it is gone after a restart.
		b.turns = (r.turns ?? []).filter((t) => !(t.dialog && !t.answer));
		const live = r.phase === "preparing" || r.phase === "thinking" || r.phase === "waiting";
		b.phase = live ? (r.instructions ? "interrupted" : r.phase === "waiting" ? "idle" : "interrupted") : r.phase;
		b.summary = r.summary ?? "";
		b.error = r.error;
		b.settled = r.settled ?? "open";
		return b;
	}
}
