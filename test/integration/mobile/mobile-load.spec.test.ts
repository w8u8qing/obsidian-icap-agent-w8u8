import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { readRecords } from "../../../src/dsl/records";
import { boot, readMain, type Phone } from "./phone";

/**
 * The built main.js on a phone: loaded where there is no Node (no fs, no process, no Buffer), with
 * Obsidian's Platform saying mobile. If this fails, the plugin fails on an iPhone.
 *
 * The model is a fake server behind the WebView's fetch (and Obsidian's requestUrl): pi-ai's faux
 * provider lives in this test's realm and cannot be handed to the bundle, so the bundle's own pi-ai
 * adapter (OpenAI Chat Completions, as DeepSeek speaks it) parses real server-sent events.
 */

const MAIN = resolve("main.js");

function sse(chunks: unknown[]): string {
	return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
}

const chunk = (delta: object, finish: string | null = null, usage?: object) => ({
	id: "c1",
	object: "chat.completion.chunk",
	created: 0,
	model: "deepseek-flash",
	choices: [{ index: 0, delta, finish_reason: finish }],
	...(usage ? { usage } : {}),
});

/** Turn 1: the agent reads the note through the `obsidian` tool. Turn 2: it answers. */
function scriptedServer(seen: { bodies: any[]; auth: string[] }) {
	return (body: any): string => {
		seen.bodies.push(body);
		const toolResult = (body.messages as any[]).some((m) => m.role === "tool");
		if (!toolResult)
			return sse([
				chunk({ role: "assistant", content: "" }),
				chunk({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "obsidian", arguments: "" } }] }),
				chunk({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify({ command: "read", path: "Heap.md" }) } }] }),
				chunk({}, "tool_calls", { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }),
			]);
		return sse([
			chunk({ role: "assistant", content: "The heap is " }),
			chunk({ content: "memory you allocate at run time." }),
			chunk({}, "stop", { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 }),
		]);
	};
}

const NOTE = "# Heap\n\nThe heap holds objects whose lifetime you manage.\n";

function quizEditor(phone: Phone, path: string, selection: string) {
	const getValue = () => phone.files.get(path)!;
	const offsetToPos = (at: number) => {
		const lines = getValue().slice(0, at).split("\n");
		return { line: lines.length - 1, ch: lines.at(-1)!.length };
	};
	return {
		getValue, offsetToPos,
		getCursor: (end: string) => offsetToPos(getValue().indexOf(selection) + (end === "to" ? selection.length : 0)),
		posToOffset: ({ line, ch }: { line: number; ch: number }) => getValue().split("\n").slice(0, line).reduce((n, s) => n + s.length + 1, ch),
		cm: { dispatch: ({ changes }: { changes: { from: number; to: number; insert: string } }) => {
			const text = getValue();
			phone.files.set(path, text.slice(0, changes.from) + changes.insert + text.slice(changes.to));
		} },
	};
}

async function settle(phone: Phone, done: () => boolean, ms = 10000) {
	const end = Date.now() + ms;
	while (!done()) {
		if (Date.now() > end) throw new Error(`timed out; notices: ${phone.notices.join(" | ")}`);
		await new Promise((r) => setTimeout(r, 20));
	}
}

describe.skipIf(!existsSync(MAIN))("main.js on a phone (no Node)", () => {
	const main = existsSync(MAIN) ? readMain(MAIN) : "";

	// Found on a real iPhone: motion's animate() read `process.env.NODE_ENV` on every call, so every
	// animation threw and whatever waited for one (keep, closing the activity) never finished. The build
	// must replace it (`define` in vite.config.ts). What is left are mentions inside strings in desktop's
	// Pi bundle (`=> process.env.NODE_ENV`), never code that runs on a phone.
	it("has no `process.env.NODE_ENV` left as code", () => {
		const uses = [...main.matchAll(/(.{3})process\.env\.NODE_ENV/g)].filter((m) => m[1] !== "=> ");
		expect(uses.length).toBe(0);
	});

	it("loads with Platform.isMobile and never asks for a Node built-in", async () => {
		const phone = await boot(main);
		expect(phone.required.filter((r) => !r.startsWith("@codemirror/") && !r.startsWith("@lezer/") && r !== "obsidian")).toEqual([]);
		expect(phone.plugin.backend.platform).toBe("mobile");
		expect(phone.plugin.backend.capabilities.fullScope).toBe(false);
		// Mobile has no status bar: the activity opens from the ribbon.
		expect(phone.plugin.statusBar).toBe(0);
		expect(phone.plugin.ribbon.map((r: any) => r.icon)).toContain("activity");
		expect([...phone.plugin.basesViews.keys()]).toEqual(["icap-activity"]);
		// Every command has an icon (the mobile toolbar shows icons); task commands are editor commands.
		for (const c of phone.plugin.commands) expect(c.icon, c.id).toBeTruthy();
		for (const id of ["ask-agent", "explain-selection", "recall-from-memory", "check-my-words", "quiz-selection", "quiz-section", "quiz-note", "concept-note"])
			expect(phone.plugin.commands.find((c: any) => c.id === id)?.editorCheckCallback, id).toBeTypeOf("function");
	});

	it("leaves the note and task list unchanged when there is no quiz material", async () => {
		const path = "Empty.md";
		const original = "---\ntitle: Empty lesson\n---\n";
		const phone = await boot(main, { files: { [path]: original } });
		const rt = phone.plugin.runtime;
		const editor = quizEditor(phone, path, "");
		for (const id of ["quiz-selection", "quiz-note"]) {
			const command = phone.plugin.commands.find((c: any) => c.id === id);
			expect(command.editorCheckCallback(false, editor, { file: phone.app.vault.getFileByPath(path) })).toBe(true);
		}
		expect(phone.notices).toEqual(expect.arrayContaining(["Select a passage to quiz yourself on.", "Add lesson text in this scope before starting a quiz."]));
		expect(phone.files.get(path)).toBe(original);
		expect(rt.blocks.size).toBe(0);
		expect(rt.ledger.tasks).toHaveLength(0);
	});

	it.each(["quiz-selection", "quiz-note"])("%s grounds the question, keeps only valid citations, and follows the saved source", async (id) => {
		const path = "Lesson.md";
		const target = "sample space";
		const original = "# Outcomes\nA sample space contains every outcome.\n\n## Events\nAn event is a set of outcomes.\n";
		const phone = await boot(main, { files: { [path]: original }, secrets: { "icap-deepseek": "sk-test" } });
		const prompts: string[] = [];
		phone.setFetch(async (_input, init) => {
			if (typeof init?.body !== "string") throw new Error("Expected a JSON request body.");
			const body = JSON.parse(init.body);
			const asked = body.messages.some((m: any) => m.role === "tool");
			const user = body.messages.find((m: any) => m.role === "user");
			prompts.push(typeof user.content === "string" ? user.content : user.content.map((p: any) => p.text ?? "").join(""));
			const args = { kind: "text", question: "Which outcomes must be included?", source_ids: ["S1", "S999"] };
			const reply = asked ? [chunk({ role: "assistant", content: "Your explanation covers every outcome." }), chunk({}, "stop")] : [
				chunk({ role: "assistant", content: "" }),
				chunk({ tool_calls: [{ index: 0, id: "question", type: "function", function: { name: "ask_learner", arguments: JSON.stringify(args) } }] }),
				chunk({}, "tool_calls"),
			];
			return new Response(sse(reply), { headers: { "content-type": "text/event-stream" } });
		});
		const editor = quizEditor(phone, path, target);
		const file = phone.app.vault.getFileByPath(path);
		const command = phone.plugin.commands.find((c: any) => c.id === id);
		expect(command.editorCheckCallback(false, editor, { file })).toBe(true);
		const rt = phone.plugin.runtime;
		const block = [...rt.blocks.values()][0];
		await settle(phone, () => block.phase === "waiting" || block.phase === "failed");
		expect(block.phase, block.error).toBe("waiting");
		const material = /<material>\n([\s\S]*?)\n<\/material>/.exec(prompts[0])?.[1] ?? "";
		expect(material).toContain(target);
		if (id === "quiz-note") expect(material).toContain("An event is a set of outcomes.");
		else {
			expect(material.split("\n").slice(1).join("\n")).toBe(target);
			expect(prompts[0]).toContain("surrounding paragraph is context only");
		}
		const turn = block.turns[0];
		expect(turn.sourceIds).toEqual(["S1"]);
		await rt.answer(block, turn, { text: "All possible outcomes." });
		await settle(phone, () => block.phase === "completed" || block.phase === "failed");
		expect(block.phase, block.error).toBe("completed");
		await rt.keepBlock(block);
		const kept = phone.files.get(path)!;
		expect(kept).toContain("All possible outcomes.");
		expect(kept).not.toContain("S999");
		const link = /\]\((obsidian:\/\/icap-quiz-source\?[^)]+)\)/.exec(kept);
		expect(link).toBeTruthy();
		const url = new URL(link![1]);
		expect(url.searchParams.get("vault")).toBe("phone");
		const anchor = url.searchParams.get("anchor")!;
		expect(original).toContain(anchor);
		// A line inserted since the quiz was kept exercises the handler's text-anchor fallback.
		phone.files.set(path, "New introduction.\n" + kept);
		const expected = editor.offsetToPos(editor.getValue().indexOf(anchor));
		let cursor, scrolled;
		phone.app.workspace.getActiveViewOfType = () => ({
			file, getMode: () => "source", setEphemeralState: () => {},
			editor: { ...editor, setCursor: (pos: unknown) => { cursor = pos; }, scrollIntoView: (range: unknown) => { scrolled = range; } },
		});
		await phone.plugin.protocolHandlers.get(url.host)(Object.fromEntries(url.searchParams));
		expect(cursor).toEqual(expected);
		expect(scrolled).toEqual({ from: expected, to: expected });
	});

	it("runs a request end to end: tool call, reply, kept record", async () => {
		const phone = await boot(main, { files: { "Heap.md": NOTE, "AGENTS.md": "Answer in British English." }, secrets: { "icap-deepseek": "sk-test" } });
		const seen = { bodies: [] as any[], auth: [] as string[] };
		const server = scriptedServer(seen);
		phone.setFetch(async (input: any, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.url;
			expect(url).toMatch(/deepseek\.com.*\/chat\/completions$/);
			seen.auth.push(new Headers(init?.headers).get("authorization") ?? "");
			const body = JSON.parse(String(init?.body));
			return new Response(server(body), { status: 200, headers: { "content-type": "text/event-stream" } });
		});
		const rt = phone.plugin.runtime;
		await rt.requestBelow("Heap.md", 2, "What is the heap?");
		const block = [...rt.blocks.values()][0];
		await settle(phone, () => block.phase === "completed" || block.phase === "failed");
		expect(block.error ?? null).toBeNull();
		expect(block.phase).toBe("completed");
		expect(seen.auth[0]).toBe("Bearer sk-test");
		// The tool ran against the vault: its result reached the model.
		const toolMsg = seen.bodies[1].messages.find((m: any) => m.role === "tool");
		expect(String(toolMsg.content)).toContain("lifetime you manage");
		// Mobile's system prompt: ICAP's tools, no file tools, no skills to read.
		const system = seen.bodies[0].messages.find((m: any) => m.role === "system" || m.role === "developer");
		expect(String(system.content)).not.toContain("read / grep / find / ls");
		expect(String(system.content)).toContain("ask_learner");
		// The vault's own AGENTS.md applies on a phone too, as Pi renders it on desktop.
		expect(String(system.content)).toContain('<project_instructions path="AGENTS.md">\nAnswer in British English.\n</project_instructions>');
		expect(block.summary).toBe("The heap is memory you allocate at run time.");
		await rt.keepBlock(block);
		const note = phone.files.get("Heap.md")!;
		// The kept record is plain Markdown, written by the runtime the desktop shares (FORMAT.md).
		expect(note).toBe("# Heap\n\nThe heap holds objects whose lifetime you manage.\n\n> [!request] What is the heap?\n> **Request:** What is the heap?\n>\n> The heap is memory you allocate at run time.\n\n");
		expect(note).not.toContain("```icap-ask");
		const records = readRecords(note);
		expect(records.records).toHaveLength(1);
		expect(records.records[0]).toMatchObject({ kind: "request" });
		expect(records.records[0]).toMatchObject({ title: "What is the heap?" });
		expect(note).toContain("memory you allocate at run time");
	});

	it("puts a missing-image notice on the mid-round request only after the agent receives it", async () => {
		const phone = await boot(main, { files: { "Heap.md": NOTE }, secrets: { "icap-deepseek": "sk-test" } });
		const seen = { bodies: [] as any[], auth: [] as string[] };
		const server = scriptedServer(seen);
		let release: (() => void) | null = null;
		phone.setFetch(async (_input: any, init?: RequestInit) => {
			if (!seen.bodies.length) await new Promise<void>((resolve) => (release = resolve));
			return new Response(server(JSON.parse(String(init?.body))), { headers: { "content-type": "text/event-stream" } });
		});
		const rt = phone.plugin.runtime;
		const done = rt.requestBelow("Heap.md", 2, "First request");
		await settle(phone, () => release !== null);
		const block = [...rt.blocks.values()][0];
		const text = "See ![[missing.png]]";
		try {
			rt.enqueue(block, text);
			await rt.deliverNow(block, block.queue[0].id);
			expect(block.queue[0].state).toBe("delivering");
			expect(block.turns).toHaveLength(1);
		} finally {
			release!();
		}
		await done;
		expect(block.phase).toBe("completed");
		expect(block.queue).toHaveLength(0);
		expect(block.turns[0].note).toBeUndefined();
		expect(block.turns[1]).toMatchObject({ answer: { text }, note: expect.stringContaining("missing.png (file not found)") });
	});

	it("a session note: each round goes into its record, a message written meanwhile follows, regenerate asks the last again", async () => {
		const phone = await boot(main, { files: { "Heap.md": NOTE }, secrets: { "icap-deepseek": "sk-test" } });
		// Started from a note: the first request links it, and that link is not what names the session.
		phone.app.workspace.getActiveFile = () => phone.app.vault.getFileByPath("Heap.md");
		const bodies: any[] = [];
		let n = 0;
		let release: (() => void) | null = null;
		phone.setFetch(async (_input: any, init?: RequestInit) => {
			const body = JSON.parse(String(init?.body));
			bodies.push(body);
			const k = ++n;
			// The first reply waits until the test has written its next message.
			if (k === 1) await new Promise<void>((r) => (release = r));
			return new Response(sse([chunk({ role: "assistant", content: `Reply ${k}.` }), chunk({}, "stop", { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 })]), {
				status: 200,
				headers: { "content-type": "text/event-stream" },
			});
		});
		const rt = phone.plugin.runtime;
		await rt.newSession();
		const [path] = [...phone.files.keys()].filter((p) => p.startsWith("Session "));
		expect(path).toMatch(/^Session \d{4}-\d{2}-\d{2} \d{4}\.md$/);
		expect(phone.files.get(path)).toContain("icap: session\n");
		const block = [...rt.blocks.values()][0];
		expect(block.live).toBe(true);

		// The first request; while the agent works, the learner writes another.
		expect(block.turns[0].draft).toBe("[[Heap]] ");
		void rt.answer(block, block.turns[0], { text: "[[Heap]] What is RAII?" });
		await settle(phone, () => release !== null);
		rt.enqueue(block, "And move semantics?");
		expect(block.queue.map((q: any) => q.text)).toEqual(["And move semantics?"]);
		release!();
		await settle(phone, () => n === 2 && block.phase === "completed" && !block.queue.length);

		// The note was named once, from the first request, and holds both rounds; the block holds neither.
		const named = "What is RAII.md";
		expect(phone.files.has(path)).toBe(false);
		expect(block.notePath).toBe(named);
		const note = phone.files.get(named)!;
		expect(note).toContain("> [!request] [[Heap]] What is RAII?\n> **Request:** [[Heap]] What is RAII?\n>\n> Reply 1.\n>\n> **Request:** And move semantics?\n>\n> Reply 2.\n\n```icap-ask");
		expect(block.turns).toEqual([]);
		expect(readRecords(note)).toMatchObject({ session: { id: block.id }, recording: [block.id] });
		// The second round was told the first from the record.
		expect(JSON.stringify(bodies[1].messages)).toContain("Reply 1.");

		// Regenerate: the last round leaves the record and comes back with the new reply.
		expect(rt.canRedo(block)).toBe(true);
		await rt.redo(block);
		await settle(phone, () => n === 3 && block.phase === "completed" && !block.turns.length);
		const again = phone.files.get(named)!;
		expect(again).not.toContain("Reply 2.");
		expect(again).toContain("> **Request:** And move semantics?\n>\n> Reply 3.\n\n```icap-ask");
		expect(readRecords(again).records[0].rounds).toHaveLength(2);

		// Ending the session leaves the record and takes the block away.
		await rt.endSession(block);
		const ended = phone.files.get(named)!;
		expect(ended).not.toContain("```icap-ask");
		expect(ended).toContain("Reply 3.");
		expect(rt.blocks.has(block.id)).toBe(false);
	});

	it("a custom endpoint that only answers through requestUrl arrives whole", async () => {
		const endpoint = { id: "lan", name: "LAN", baseUrl: "http://192.168.1.20:11434/v1", api: "openai-completions", models: ["qwen3"], transport: "whole", hasKey: false };
		const phone = await boot(main, { files: { "Heap.md": NOTE }, data: { settings: { mobileEndpoints: [endpoint], mobileModel: "lan/qwen3" } } });
		const seen = { bodies: [] as any[], auth: [] as string[] };
		const server = scriptedServer(seen);
		// The WebView's fetch is refused (CORS); only requestUrl reaches the server.
		phone.setFetch(async () => {
			throw new TypeError("Load failed");
		});
		const urls: string[] = [];
		phone.setRequestUrl(async (req) => {
			urls.push(req.url);
			return { status: 200, headers: { "content-type": "text/event-stream" }, text: server(JSON.parse(String(req.body))) };
		});
		const phases: string[] = [];
		const rt = phone.plugin.runtime;
		await rt.requestBelow("Heap.md", 2, "What is the heap?");
		const block = [...rt.blocks.values()][0];
		const watch = setInterval(() => block.agentPhase && phases.at(-1) !== block.agentPhase && phases.push(block.agentPhase), 1);
		await settle(phone, () => block.phase === "completed" || block.phase === "failed");
		clearInterval(watch);
		expect(block.error ?? null).toBeNull();
		expect(urls).toEqual(["http://192.168.1.20:11434/v1/chat/completions", "http://192.168.1.20:11434/v1/chat/completions"]);
		expect(block.summary).toBe("The heap is memory you allocate at run time.");
	});

	it("without a key, the task says so and offers the settings", async () => {
		const phone = await boot(main, { files: { "Heap.md": NOTE } });
		const rt = phone.plugin.runtime;
		await rt.requestBelow("Heap.md", 2, "What is the heap?");
		const block = [...rt.blocks.values()][0];
		await settle(phone, () => block.phase === "failed");
		expect(block.error).toMatch(/API key/);
		expect(phone.notices.some((n) => /Open settings/.test(n))).toBe(true);
	});

	it("a connection lost mid-reply interrupts the task; continue resumes it", async () => {
		const phone = await boot(main, { files: { "Heap.md": NOTE }, secrets: { "icap-deepseek": "sk-test" } });
		const seen = { bodies: [] as any[], auth: [] as string[] };
		const server = scriptedServer(seen);
		let drop = true;
		phone.setFetch(async (_input: any, init?: RequestInit) => {
			if (drop) {
				drop = false;
				throw new TypeError("Load failed");
			}
			return new Response(server(JSON.parse(String(init?.body))), { status: 200, headers: { "content-type": "text/event-stream" } });
		});
		const rt = phone.plugin.runtime;
		await rt.requestBelow("Heap.md", 2, "What is the heap?");
		const block = [...rt.blocks.values()][0];
		await settle(phone, () => block.phase === "interrupted" || block.phase === "failed" || block.phase === "completed");
		expect(block.phase).toBe("interrupted");
		await rt.resume(block);
		await settle(phone, () => block.phase === "completed" || block.phase === "failed");
		expect(block.phase).toBe("completed");
		expect(block.summary).toContain("memory you allocate");
	});

	it("settings render on a phone: a key per provider, custom endpoints, no login", async () => {
		const phone = await boot(main, { secrets: { "icap-anthropic": "sk-ant" } });
		const el = phone.window.document.createElement("div");
		phone.plugin.backend.accounts.render(el, () => undefined);
		const names = [...el.querySelectorAll(".setting-item-name")].map((n: any) => n.textContent);
		expect(names).toEqual(expect.arrayContaining(["Anthropic", "OpenAI", "Google Gemini", "OpenRouter", "DeepSeek", "Mistral", "Groq", "xAI", "API keys", "Custom endpoints", "Add endpoint"]));
		expect(el.textContent).toContain("Get a key");
		expect(el.querySelectorAll(".icap-inline-icon.is-ok")).toHaveLength(1);
		const models = await phone.plugin.backend.probeModels("isolated");
		expect(models.current).toMatch(/^anthropic\//);
		expect(models.available.every((m: string) => m.startsWith("anthropic/"))).toBe(true);
	});

	it("preserves prose written alongside ask_learner while waiting and when kept", async () => {
		const phone = await boot(main, { files: { "Heap.md": NOTE }, secrets: { "icap-deepseek": "sk-test" } });
		let call = 0;
		phone.setFetch(async () => {
			if (++call === 1) {
				const args = JSON.stringify({ kind: "text", question: "What happens if you free it twice?" });
				return new Response(
					sse([
						chunk({ role: "assistant", content: "Heap memory stays alive until you free it." }),
						chunk({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "ask_learner", arguments: args } }] }),
						chunk({}, "tool_calls", { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 }),
					]),
					{ status: 200, headers: { "content-type": "text/event-stream" } },
				);
			}
			return new Response(
				sse([chunk({ role: "assistant", content: "Right — double free is undefined behavior." }), chunk({}, "stop", { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 })]),
				{ status: 200, headers: { "content-type": "text/event-stream" } },
			);
		});
		const rt = phone.plugin.runtime;
		const running = rt.requestBelow("Heap.md", 2, "Explain the heap");
		await settle(phone, () => {
			const b = [...rt.blocks.values()][0];
			return !!b && (b.phase === "waiting" || b.phase === "failed");
		});
		const block = [...rt.blocks.values()][0];
		expect(block.phase).toBe("waiting");
		expect(block.turns[0].reply).toBe("Heap memory stays alive until you free it.");
		expect(block.turns[1].question).toBe("What happens if you free it twice?");

		await rt.answer(block, block.turns[1], { text: "Undefined behavior" });
		await running;
		expect(block.phase).toBe("completed");
		await rt.keepBlock(block);
		const note = phone.files.get("Heap.md")!;
		expect(note).toContain("Heap memory stays alive until you free it.");
		expect(note).toContain("Right — double free is undefined behavior.");
	});
});
