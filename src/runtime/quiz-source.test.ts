import { describe, expect, it } from "vite-plus/test";
import { keptQuizRecords, prepareQuizSource } from "./quiz-source";

const marked = [
	'<!-- icap quiz id=q7 date=2026-11-27 topic="Unit A" -->',
	"> [!practice] Renamed by the learner",
	"> **1.** Old question",
	"> *My answer:* An old mistake ?",
].join("\n");

describe("clean quiz source and original positions", () => {
	it("removes kept and legacy quizzes, retaining teacher exercises and adjacent callouts", () => {
		const teacher = "> [!practice] 老师给的练习\n> Explain your reasoning.";
		const note = [marked, teacher, "", "> [!practice] Understanding check — Old unit", "> **1.** Legacy", "",
			"> [!practice] 理解检验 — 中文旧单元", "> **1.** 旧题", "# Next"].join("\n");
		const source = prepareQuizSource(note, 0, note.length);
		expect(source.text).toBe([teacher, "", "", "# Next"].join("\n"));
		expect(source.previousQuizzes).toBe(3);
		const records = keptQuizRecords(note);
		expect(records).toHaveLength(1);
		expect(records[0].evidence.id).toBe("q7");
		expect(note.slice(records[0].from, records[0].to)).toBe(marked);
	});

	it("skips live fences including indented old spellings and longer closing delimiters, preserving examples", () => {
		const example = ["````markdown", "```icap-ask", "kind: quiz", "```", marked, "````"].join("\n");
		const live = ["  ~~~ icpa-ask", "  id: live1", "  kind: quiz", "  ---", "  secret", "  ~~~~"].join("\n");
		const template = ["```icap-ask", "id: example", "kind: quiz", "authored: yes", "---", "starter question", "```"].join("\n");
		const note = [example, live, "# Kept heading", template, "The conclusion"].join("\n");
		const source = prepareQuizSource(note, 0, note.length);
		expect(source.text).toBe([example, "# Kept heading", "The conclusion"].join("\n"));
		expect(source.previousQuizzes).toBe(1);
		expect(keptQuizRecords(note)).toEqual([]);
	});

	it("clips ranges against whole-note structures and maps clean slices back without crossing omissions", () => {
		const note = ["---", "tag: course", "---", "A🙂段落", marked, "结论BCD"].join("\n");
		const chosen = prepareQuizSource(note, note.indexOf("tag:"), note.indexOf("D"));
		expect(chosen.text).toBe("A🙂段落\n结论BC");
		for (let a = 0; a <= chosen.text.length; a++) {
			for (let b = a; b <= chosen.text.length; b++) {
				const ranges = chosen.originalRanges(a, b);
				expect(ranges.map((r) => note.slice(r.from, r.to)).join("")).toBe(chosen.text.slice(a, b));
				expect(ranges.every((r) => r.to <= note.indexOf(marked) || r.from >= note.indexOf("结论"))).toBe(true);
			}
		}
		const marker = note.indexOf("icap quiz");
		expect(prepareQuizSource(note, marker, marker + 2).text).toBe("");
		expect(prepareQuizSource(note, note.indexOf("mistake"), note.length).text).toBe("结论BCD");
		expect(prepareQuizSource(note, note.indexOf("结论"), note.length).previousQuizzes).toBe(1);
	});

	it("advances rotation for the same highlighted passage when its quiz was saved below it", () => {
		const selected = "Long passage. ".repeat(1200);
		const prefix = "Introduction\n";
		const note = prefix + selected;
		const current = prepareQuizSource(note, prefix.length, note.length);
		const repeat = prepareQuizSource(note + "\n\n" + marked, prefix.length, note.length);
		expect(current.text).toBe(selected);
		expect(repeat.text).toBe(current.text);
		expect(current.previousQuizzes).toBe(0);
		expect(repeat.previousQuizzes).toBe(1);
	});

	it("keeps CRLF original coordinates and skips metadata and records written with CRLF", () => {
		const note = ["---", "tag: windows", "...", "A", marked, "B"].join("\n").replaceAll("\n", "\r\n");
		const source = prepareQuizSource(note, 0, note.length);
		expect(source.text).toBe("A\r\nB");
		const spans = source.originalRanges(0, source.text.length);
		expect(spans.map((r) => note.slice(r.from, r.to))).toEqual(["A\r\n", "B"]);
		const [record] = keptQuizRecords(note);
		expect(note.slice(record.from, record.to)).toBe(marked.replaceAll("\n", "\r\n"));
	});
});
