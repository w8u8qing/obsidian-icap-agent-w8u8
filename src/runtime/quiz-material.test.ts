import { describe, expect, it } from "vite-plus/test";
import { keptMarkdown } from "./kept";
import { quizMaterial } from "./quiz-material";
import type { AskBlock } from "./state.svelte";

describe("source material for a quiz command", () => {
	it("draws on all parts of a long headed note and reports the positions actually sent", () => {
		const sections = ["First", "Middle", "Last"].map((name) => `## ${name}\n${"a".repeat(6800)}\n${name} conclusion`);
		const note = ["---", "secret: property", "---", ...sections].join("\n");
		const result = quizMaterial(note, 0, 0, "note", "Lesson");
		expect(result.material.length).toBeLessThanOrEqual(12000);
		expect(result.material).not.toContain("secret");
		for (const title of ["First", "Middle", "Last"]) {
			expect(result.material).toContain(`## ${title}`);
			expect(result.material).toContain(`${title} conclusion`);
		}
		expect(result.coverage).toContain("Note body · excerpts");
		const rows = note.split("\n");
		const offset = (line: string, col: string) => rows.slice(0, Number(line) - 1).reduce((n, s) => n + s.length + 1, 0) + Number(col) - 1;
		const sent = Array.from(result.coverage.matchAll(/(\d+):(\d+)–(\d+):(\d+)/g), ([, l, c, last, end]) =>
			note.slice(offset(l, c), offset(last, end) + 1));
		expect(sent.join("\n\n[…]\n\n")).toBe(result.material);
	});

	it("samples beginning, interior and end of an unheaded transcript, even on a single line", () => {
		const note = Array.from({ length: 100 }, (_, i) => String(i).padStart(2, "0").repeat(250)).join("");
		const { material } = quizMaterial(note, 0, 0, "note", "Transcript");
		const parts = material.split("\n\n[…]\n\n");
		expect(parts.length).toBeGreaterThan(2);
		expect(parts.every((part, i) => i === 0 || note.indexOf(part) > note.indexOf(parts[i - 1]))).toBe(true);
		expect(material.startsWith("000")).toBe(true);
		expect(material.endsWith("999")).toBe(true);
		expect(material.length).toBeLessThanOrEqual(12000);
	});

	it("spreads a bounded sample across many headings and ignores heading-like lines in code", () => {
		const chapters = Array.from({ length: 10 }, (_, i) => `## Unit ${i}\n${"x".repeat(1800)}`);
		chapters[4] += "\n~~~\n" + Array.from({ length: 80 }, (_, i) => `## comment ${i}`).join("\n") + "\n~~~";
		const note = chapters.join("\n");
		const { material } = quizMaterial(note, 0, 0, "note", "Lesson");
		expect(material.match(/^## Unit \d+$/gm)).toEqual([0, 2, 4, 5, 7, 9].map((i) => `## Unit ${i}`));
		expect(material.length).toBeLessThanOrEqual(12000);
	});

	it("identifies the selected passage for either command and keeps the 40-character threshold", () => {
		const selected = "x".repeat(41);
		const note = `## First\n  ${selected}  \n## Next\nSecond\n`;
		for (const scope of ["section", "note"] as const) {
			const quiz = quizMaterial(note, 9, 53, scope, "Lesson");
			expect(quiz).toMatchObject({ material: selected, topic: "First", scopeLabel: "the selected passage" });
			expect(quiz.coverage).toContain("Selection · full text · original line:column 2:3–2:43");
		}
		expect(quizMaterial(note, 11, 51, "note", "Lesson").material).toBe(note);
		const sectionQuiz = quizMaterial(note, 11, 51, "section", "Lesson");
		expect(sectionQuiz.coverage).toContain("Section · full text");
		expect(sectionQuiz.material).not.toContain("Second");
	});

	it("does not send a split emoji at a long selected passage's cutoff", () => {
		const note = "a".repeat(11999) + "🙂 after the cutoff";
		const quiz = quizMaterial(note, 0, note.length, "note", "Lesson");
		expect(quiz.material).toBe("a".repeat(11999));
		expect(quiz.coverage).toContain("Selection · excerpts · original line:column 1:1–1:11999");
	});

	it("samples authored follow-up material without either generation of exercise fence", () => {
		const note = [
			"---", "hidden: property", "---", "## First", "a".repeat(12500),
			"~~~icap-ask", "hidden current question", "~~~",
			"~~~icpa-ask", "hidden legacy question", "~~~",
			"## Last", "reason to remember",
		].join("\n");
		const quiz = quizMaterial(note, 0, 0, "authored", "Guide");
		expect(quiz.material).not.toContain("hidden");
		expect(quiz.material).toContain("## First");
		expect(quiz.material).toContain("reason to remember");
		expect(quiz.material.length).toBeLessThanOrEqual(12000);
		expect(quiz.scopeLabel).toContain("supplied excerpts");
		expect(quiz.coverage).toContain("Follow-up material · excerpts · line:column after removing properties and ICAP blocks 1:1");
	});

	it("keeps the original source range with the answers and accepts quizzes without it", () => {
		const quiz = { kind: "quiz", id: "q", topic: "Lesson", turns: [], summary: "Finished" } as unknown as AskBlock;
		const legacy = keptMarkdown(quiz, [], "2026-11-27");
		const source = quizMaterial("## Lesson\nExample", 0, 0, "note", "Lesson").coverage;
		quiz.quizSource = source;
		const kept = keptMarkdown(quiz, [], "2026-11-27");
		expect(kept).toContain(legacy);
		expect(kept).toContain(source);
	});
});
