import { describe, expect, it } from "vite-plus/test";
import { keptMarkdown } from "./kept";
import { quizMistakes } from "./quiz-mistakes";
import type { AskBlock, Turn } from "./state.svelte";

function question(id: string, verdict?: Turn["verdict"]): Turn {
	return { id, kind: "text", question: `Question ${id}`, answer: { text: `Answer ${id}` }, verdict };
}

function kept(id: string, date: string, turns: Turn[]) {
	const block = { id, kind: "quiz", topic: "Lesson", turns, summary: "Excluded summary" } as AskBlock;
	return keptMarkdown(block, [], date);
}

describe("reviewing mistakes from kept quizzes", () => {
	it("uses only graded missed turns, with multiline answers and rendered choices", () => {
		const turns = [
			question("holds", "holds"),
			{ ...question("partial", "partly"), question: "First line\nsecond line", answer: { text: "first paragraph\n\nsecond paragraph" } },
			{ ...question("redo", "reconsider"), kind: "multi" as const, options: [{ id: "a", label: "First" }, { id: "b", label: "Second" }], answer: { choices: ["a", "b"] } },
			question("ungraded"),
		];
		const record = kept("q", "2026-12-01", turns);
		for (const md of [record, record.replaceAll("My answer:", "我的回答：").replaceAll("\n", "\r\n")]) {
			const history = quizMistakes(md).split("\n").map((line) => JSON.parse(line));
			expect(history).toEqual([
				{ previousQuestion: "First line\nsecond line", historicalLearnerAnswer: "first paragraph\n\nsecond paragraph", previousVerdict: "partly" },
				{ previousQuestion: "Question redo", historicalLearnerAnswer: "(a) First; (b) Second", previousVerdict: "reconsider" },
			]);
		}
	});

	it("skips unmarked teacher exercises, code examples and records with no missed answers", () => {
		const valid = kept("student", "2026-12-01", [question("redo", "reconsider")]);
		const unmarked = valid.slice(valid.indexOf("\n") + 1);
		const held = kept("held", "2026-12-01", [question("understood", "holds")]);
		expect(quizMistakes([unmarked, "````markdown", valid, "````", held].join("\n"))).toBe("");
	});

	it("keeps recently graded questions first within a bounded prompt", () => {
		const records = Array.from({ length: 15 }, (_, i) => {
			const id = String(i + 1).padStart(2, "0");
			return kept(id, `2026-11-${id}`, [{ ...question(id, "partly"), answer: { text: "x".repeat(4000) } }]);
		});
		const result = quizMistakes(records.reverse().join("\n\n"));
		expect(result.length).toBeLessThanOrEqual(4000);
		expect(result.split("\n")[0]).toContain("Question 15");
		expect(result).not.toContain("Question 01");
	});

	it("does not misread an ungraded answer's punctuation as a prior verdict", () => {
		const ungraded = { ...question("ungraded"), answer: { text: "Uncertain ?" } };
		const result = quizMistakes(kept("id", "2026-12-01", [ungraded, question("partial", "partly")]));
		expect(result).toContain("Question partial");
		expect(result).not.toContain("Uncertain");
	});
});
