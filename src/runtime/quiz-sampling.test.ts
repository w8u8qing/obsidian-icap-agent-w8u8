import { describe, expect, it } from "vite-plus/test";
import { QUIZ_GAP, quizCitationRanges, quizExcerpts } from "./quiz-sampling";

function material(text: string, round = 0) {
	return quizExcerpts(text, round).map(({ from, to }) => text.slice(from, to)).join(QUIZ_GAP);
}

describe("quiz excerpts", () => {
	it("redistributes the budget across short summaries and sections with substantial text", () => {
		const summaries = new Set([1, 3, 5, 8, 10, 12]);
		const sections = Array.from({ length: 12 }, (_, i) => `## 第${i + 1}节\n${summaries.has(i + 1) ? "小结。" : "正文内容。".repeat(520)}`);
		const source = sections.join("\n");
		const sample = material(source);
		for (const section of sections) expect(sample).toContain(section.slice(0, 14));
		expect(sample.length).toBeGreaterThan(11000);
		expect(sample.length).toBeLessThanOrEqual(12000);
	});

	it("reaches the beginning, middle and conclusion of a long single passage", () => {
		const note = "开始" + "段落🙂".repeat(13000) + "结束";
		const ranges = quizExcerpts(note);
		expect(ranges[0].from).toBe(0);
		expect(ranges.at(-1)?.to).toBe(note.length);
		expect(ranges.some(r => r.from <= note.length / 2 && r.to >= note.length / 2 - 1000)).toBe(true);
		for (const round of [0, 1, 2, 20]) {
			const sample = material(note, round);
			expect(sample.length).toBeLessThanOrEqual(12000);
			expect(sample).not.toMatch(/[\uD800-\uDFFF]/u);
		}
	});

	it("covers omitted passages on later rounds and repeats a round deterministically", () => {
		const sections = Array.from({ length: 100 }, (_, i) => `## Topic ${i}\n${"x".repeat(350)}`);
		const source = sections.join("\n");
		const first = quizExcerpts(source);
		expect(first).toEqual(quizExcerpts(source));
		expect(first).not.toEqual(quizExcerpts(source, 1));
		const seen = new Uint8Array(source.length);
		for (let i = 0; i < 10; i++) {
			for (const range of quizExcerpts(source, i)) seen.fill(1, range.from, range.to);
			expect(material(source, i).length).toBeLessThanOrEqual(12000);
		}
		expect(seen.every(Boolean)).toBe(true);
	});

	it("keeps code fences and display equations intact whenever they fit", () => {
		const code = "~~~text\n" + "## This is not a heading\n".repeat(170) + "~~~";
		const math = "$$\n" + "a+b = c \\\\\n".repeat(380) + "$$";
		const note = ["## Start", "example ".repeat(800), code, math, "## End", "a tail ".repeat(1200)].join("\n\n");
		for (const block of [code, math]) {
			const index = note.indexOf(block);
			let sampled = false;
			for (let round = 0; round < 5; round++) {
				for (const { from, to } of quizExcerpts(note, round)) {
					if (from >= index + block.length || to <= index) continue;
					expect(from).toBeLessThanOrEqual(index);
					expect(to).toBeGreaterThanOrEqual(index + block.length);
					sampled = true;
				}
			}
			expect(sampled).toBe(true);
		}
	});

	it("cuts at paragraph and transcript line boundaries where available", () => {
		const note = Array.from({ length: 2000 }, (_, i) => `[${i}] This is one subtitle cue and one complete sentence.`).join("\n");
		for (const { from, to } of quizExcerpts(note)) {
			if (from) expect(note[from - 1]).toBe("\n");
			if (to !== note.length) expect(note[to - 1]).toBe("\n");
		}
	});

	it("creates contiguous citable passages within one heading without cutting its equation", () => {
		const math = "$$\n" + "a+b=c\n".repeat(300) + "$$";
		const source = ["## Lesson", "🙂 paragraph。".repeat(150), math, "another sentence. ".repeat(120)].join("\n\n");
		const ranges = quizCitationRanges(source);
		expect(ranges.length).toBeGreaterThan(2);
		expect(ranges.map(r => source.slice(r.from, r.to)).join("")).toBe(source);
		expect(ranges.filter(r => r.from < source.indexOf(math) + math.length && r.to > source.indexOf(math))).toHaveLength(1);
		expect(quizCitationRanges("")).toEqual([]);
	});

	it("returns exact short sources and handles an oversized indivisible block", () => {
		expect(quizExcerpts("")).toEqual([]);
		expect(material("x".repeat(12000))).toBe("x".repeat(12000));
		const equation = "$$\n" + "x".repeat(16000) + "\n$$";
		expect(material(equation)).toContain("x");
		expect(material(equation).length).toBeLessThanOrEqual(12000);
	});
});
