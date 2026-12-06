import { describe, expect, it } from "vite-plus/test";
import { keptMarkdown } from "./kept";
import { quizMaterial } from "./quiz-material";
import type { AskBlock } from "./state.svelte";

describe("source material for a quiz command", () => {
	it("spends the remaining budget on lesson text when six of twelve sections are short summaries", () => {
		const short = new Set([1, 3, 5, 8, 10, 12]);
		const sections = Array.from({ length: 12 }, (_, i) => `## Unit ${i + 1}\n` + (short.has(i + 1) ? "小结。" : "正文内容。".repeat(520)));
		const result = quizMaterial(sections.join("\n"), 0, 0, "note", "Lesson");
		expect(result.material.length).toBeGreaterThan(10000);
		expect(result.material.length).toBeLessThanOrEqual(12000);
		expect(new Set(result.excerpts.map((s) => s.heading))).toEqual(new Set(sections.map((_, i) => `Unit ${i + 1}`)));
	});

	it("uses the command's requested scope even if the user has a selection", () => {
		const note = "## First\n  充分条件  " + "x".repeat(44) + "\n## Next\nSecond";
		const from = note.indexOf("充分");
		for (const n of [4, 40, 41]) {
			const quiz = quizMaterial(note, from, from + n, "selection", "Lesson");
			expect(quiz.material).toBe(note.slice(from, from + n).trim());
			expect(quiz.topic).toBe("First");
			expect(quizMaterial(note, from, from + n, "section", "Lesson").material).toContain("## First");
			expect(quizMaterial(note, from, from + n, "note", "Lesson").material).toContain("Second");
		}
		const short = quizMaterial(note, from, from + 4, "selection", "Lesson");
		expect(short.selectionContext).toContain("xxxx");
		expect(short.selectionContext).not.toContain("Second");
		expect(short.coverage).toContain("original line:column 2:3–2:6");
	});

	it("includes later conclusions and complete Unicode characters in a long section or selected passage", () => {
		const note = "## Lesson\n" + "🙂".repeat(7500) + "\nFinal conclusion.";
		for (const scope of ["selection", "section", "note"] as const) {
			const { material, excerpts } = quizMaterial(note, 0, note.length, scope, "Lesson");
			expect(material.length).toBeLessThanOrEqual(12000);
			expect(material).toContain("Final conclusion.");
			for (const excerpt of excerpts) expect(excerpt.text).not.toMatch(/\p{Surrogate}/u);
		}
	});

	it("gives separate question sources to passages in one fully supplied section", () => {
		const note = "## Lecture\n" + ["definition ", "example ", "conclusion "].map(word => word.repeat(100)).join("\n\n");
		const quiz = quizMaterial(note, 0, 0, "note", "Lesson");
		expect(quiz.material).toBe(note);
		expect(quiz.excerpts.length).toBeGreaterThan(1);
		expect(quiz.excerpts.at(-1)?.text).toContain("conclusion");
		expect(quiz.excerpts.at(-1)?.fromLine).toBeGreaterThan(1);
	});

	it("links every supplied excerpt directly to the original note after removing exercise records", () => {
		const note = [
			"---", "secret: property", "---", "# Introduction", "Definition.",
			"~~~icap-ask", "id: q1", "kind: quiz", "---", "A live question", "~~~",
			"<!-- icap quiz id=q2 date=2026-11-27 holds=0 partly=0 reconsider=1 -->",
			"> [!practice] Understanding check — Intro", "> Wrong answer.",
			"## Example", "The example explained.",
		].join("\n");
		const rows = note.split("\n");
		const offset = (line: number, col: number) => rows.slice(0, line - 1).reduce((n, s) => n + s.length + 1, 0) + col - 1;
		for (const scope of ["note", "authored", "selection"] as const) {
			const { excerpts, material, coverage } = quizMaterial(note, 0, note.length, scope, "Guide");
			expect(material).not.toMatch(/secret|live question|Wrong answer/);
			expect(excerpts.map((r) => r.heading)).toEqual(["Introduction", "Example"]);
			for (const r of excerpts) {
				expect(note.slice(offset(r.fromLine, r.fromCol), offset(r.toLine, r.toCol) + 1)).toBe(r.text);
				expect(coverage).toContain(`${r.fromLine}:${r.fromCol}–${r.toLine}:${r.toCol}`);
			}
		}
	});

	it("returns no question sources for a properties-only note or a blank selection", () => {
		for (const scope of ["authored", "section", "note", "selection"] as const) {
			const note = "---\r\ncourse: 245\r\n---";
			const quiz = quizMaterial(note, 0, note.length, scope, "Lesson");
			expect(quiz.excerpts).toEqual([]);
			expect(quiz.coverage).toContain("no source text");
		}
		expect(quizMaterial("abc   d", 3, 6, "selection", "Lesson").excerpts).toEqual([]);
	});

	it("keeps the original source range with the answers and accepts older quizzes without citations", () => {
		const quiz = { kind: "quiz", id: "q", topic: "Lesson", turns: [], summary: "Finished" } as unknown as AskBlock;
		const legacy = keptMarkdown(quiz, [], "2026-11-27");
		quiz.quizSource = quizMaterial("## Lesson\nExample", 0, 0, "note", "Lesson").coverage;
		expect(keptMarkdown(quiz, [], "2026-11-27")).toContain(legacy);
		expect(keptMarkdown(quiz, [], "2026-11-27")).toContain(quiz.quizSource);
	});
});
