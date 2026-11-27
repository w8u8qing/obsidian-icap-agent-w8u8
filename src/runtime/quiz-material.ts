import { fencedLines, glossAnchor, headingLevel, lineAt, sectionBounds, splitLines, stripFrontmatter } from "../dsl/text";
import { L } from "../i18n";

const BUDGET = 12000;
const GAP = "\n\n[…]\n\n";

/** Divide by Markdown sections, or by position for an unheaded transcript. */
function excerpts(text: string, wholeNote: boolean) {
	if (text.length <= BUDGET || !wholeNote) return [{ from: 0, to: Math.min(text.length, BUDGET) }];
	const lines = splitLines(text);
	const fenced = fencedLines(lines);
	const starts = [0, ...lines.filter((line) => line.from > 0 && !fenced[line.n] && headingLevel(line.text)).map((line) => line.from)];
	if (starts.length === 1) {
		const count = 6;
		const width = Math.floor((BUDGET - (count - 1) * GAP.length) / count);
		return Array.from({ length: count }, (_, i) => {
			const from = Math.round(i * (text.length - width) / (count - 1));
			return { from, to: from + width };
		});
	}
	const count = Math.min(6, starts.length);
	const sections = Array.from({ length: count }, (_, i) => {
		const index = Math.round(i * (starts.length - 1) / (count - 1));
		const from = starts[index];
		const to = starts[index + 1] ?? text.length;
		return { from, to, length: to - from, budget: 0 };
	});
	// Short sections give the space they do not need to the remaining, longer ones.
	let remaining = BUDGET - (2 * count - 1) * GAP.length;
	[...sections].sort((a, b) => a.length - b.length).forEach((section, i) => {
		section.budget = Math.min(section.length, Math.floor(remaining / (count - i)));
		remaining -= section.budget;
	});
	return sections.flatMap(({ from, to, length, budget }) => {
		if (budget === length) return [{ from, to }];
		const half = Math.floor(budget / 2);
		return [{ from, to: from + half }, { from: to - (budget - half), to }];
	});
}

export function quizMaterial(note: string, from: number, to: number, scope: "section" | "note" | "authored", name: string) {
	const rawSelection = note.slice(from, to);
	const selection = rawSelection.trim();
	const authored = scope === "authored";
	const kind = selection.length > 40 && !authored ? "selection" : scope;
	let start: number;
	let end: number;
	let insertAt: number;
	let topic: string;
	let label: string;
	let source: string;
	if (kind === "selection") {
		start = from + rawSelection.length - rawSelection.trimStart().length;
		end = start + selection.length;
		insertAt = glossAnchor(note, to);
		topic = sectionBounds(note, from).title ?? name;
		label = L("Selection", "选区");
		source = "the selected passage";
	} else if (kind === "section") {
		const section = sectionBounds(note, from);
		start = section.from;
		end = section.to;
		insertAt = section.to;
		topic = section.title ?? name;
		label = L("Section", "本节");
		source = `the section "${topic}"`;
	} else {
		start = note.length - stripFrontmatter(note).body.length;
		end = note.length;
		insertAt = note.length;
		topic = name;
		label = authored ? L("Follow-up material", "反馈与追问取材") : L("Note body", "笔记正文");
		source = `the note "${name}"${authored ? " with ICAP exercise blocks removed" : ""}`;
	}
	const body = note.slice(start, end);
	const text = authored ? body.replace(/^(`{3,}|~{3,})(?:icap|icpa)-ask[\s\S]*?^\1\s*$/gm, "") : body;
	const ranges: { from: number; to: number }[] = [];
	for (const range of excerpts(text, kind === "note" || authored)) {
		if (range.from && /[\uDC00-\uDFFF]/.test(text.charAt(range.from))) range.from++;
		if (range.to < text.length && /[\uD800-\uDBFF]/.test(text.charAt(range.to - 1))) range.to--;
		const previous = ranges.at(-1);
		if (previous && previous.to === range.from) previous.to = range.to;
		else ranges.push(range);
	}
	const sampled = text.length > BUDGET;
	const lines = splitLines(authored ? text : note);
	const position = (offset: number) => {
		const at = authored ? offset : start + offset;
		const line = lineAt(lines, at);
		return `${line.n + 1}:${at - line.from + 1}`;
	};
	const locations = ranges.map((r) => `${position(r.from)}–${position(Math.max(r.from, r.to - 1))}`).join(", ");
	const coordinates = authored ? L("line:column after removing properties and ICAP blocks", "移除属性和 ICAP 提问块后的行:列") : L("original line:column", "原文行:列");
	const coverage = text.length
		? L(`${label} · ${sampled ? "excerpts" : "full text"} · ${coordinates} ${locations}`,
			`${label} · ${sampled ? "节选" : "全文"} · ${coordinates} ${locations}`)
		: L(`${label} · no source text`, `${label} · 取材范围内没有正文`);
	return { material: ranges.map((r) => text.slice(r.from, r.to)).join(GAP), coverage, topic, insertAt, scopeLabel: sampled ? `the supplied excerpts from ${source}` : source };
}
