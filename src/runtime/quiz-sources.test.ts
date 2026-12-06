import { describe, expect, it } from "vite-plus/test";
import type { NoteContext } from "./context";
import { AskBlock } from "./state.svelte";
import { quizPrompt } from "../agent/prompts";
import { keptMarkdown } from "./kept";
import { transcriptOf } from "./transcript";
import { citedQuizIds, quizSourceAnchor, quizSourcePosition, quizSourceReceipt } from "./quiz-sources";

const excerpt = { id: "S1", heading: "A [test]", fromLine: 2, fromCol: 2, toLine: 2, toCol: 8, text: "formula" };
const source = quizSourceAnchor(excerpt);

describe("quiz citations", () => {
	it("labels each source in the prompt with its original heading, coordinates and text", () => {
		const ctx: NoteContext = { path: "Lecture.md", title: "Lecture", headingTrail: ["Cursor elsewhere"], background: "", links: [], frontmatter: "", passage: "", section: "", note: "" };
		const prompt = quizPrompt(ctx, excerpt.text, "the note", [excerpt]);
		expect(prompt).toContain("[S1 | A [test] | 2:2–2:8]\nformula");
		expect(prompt).toContain("source_ids");
		expect(prompt).not.toContain("Cursor elsewhere");
		expect(prompt.split(excerpt.text)).toHaveLength(2);
	});

	it("discard unknown IDs, deduplicate valid ones and preserve missing citations as unattributed", () => {
		expect(citedQuizIds(["S1", "S1", "invented", 0], [source])).toEqual(["S1"]);
		expect(citedQuizIds(["invented"], [source])).toBeUndefined();
		expect(citedQuizIds(undefined, [source])).toBeUndefined();
		expect(quizSourceReceipt([source], [{ sourceIds: ["S1"] }, { sourceIds: ["S1"] }])).toContain("1 of 1");
		expect(quizSourceReceipt([source], [{}])).toContain("0 of 1");
	});

	it("jumps to the original column or a unique moved copy and skips generated records", () => {
		expect(quizSourcePosition("Intro\n= formula", { ...source, fromCol: 3 })).toBe(8);
		expect(quizSourcePosition("Intro\nAnother line\nformula", source)).toBe(19);
		expect(quizSourcePosition("formula\nand another formula", source)).toBeNull();
		const practice = "<!-- icap quiz id=q1 date=2026-11-27 -->\n> [!practice] Understanding check — Lesson\n> formula";
		expect(quizSourcePosition(practice, source)).toBeNull();
		const note = practice + "\n\nformula";
		expect(quizSourcePosition(note, source)).toBe(note.lastIndexOf("formula"));
		expect(quizSourcePosition("Changed entirely", source)).toBeNull();
	});

	it("keeps each answer linked and preserves its evidence across reloads and continuation", () => {
		const block = new AskBlock("q1", "quiz", "Lectures", "folder/a (1).md");
		block.quizExcerpts = [source];
		block.turns = [{ id: "u1", question: "Where?", kind: "text", sourceIds: ["S1"], answer: { text: "Here" } }];
		const record = block.toJSON();
		const reopened = AskBlock.from(record);
		expect(reopened.quizExcerpts).toEqual([source]);
		expect(transcriptOf(reopened)).toContain("Source IDs: S1");
		const md = keptMarkdown(reopened, [], "2026-11-27", "My vault");
		const url = new URL(md.match(/obsidian:\/\/icap-quiz-source\?[^)]+/)![0]);
		expect(url.searchParams.get("vault")).toBe("My vault");
		expect(url.searchParams.get("path")).toBe(block.notePath);
		expect(url.searchParams.get("anchor")).toBe("formula");
		expect(md).toContain("Sources: [S1 · A \\[test\\] · 2:2–2:8]");
		expect(md).toContain("1 of 1");
		reopened.quizExcerpts.push({ ...source, id: "S2" });
		expect(keptMarkdown(reopened)).toContain("Uncited: S2 (2:2)");
		expect(AskBlock.from({ ...record, quizExcerpts: undefined }).quizExcerpts).toEqual([]);
	});
});
