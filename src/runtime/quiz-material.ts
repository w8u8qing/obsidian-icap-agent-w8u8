import { fencedLines, frontmatterEnd, glossAnchor, headingLevel, lineAt, paragraphBounds, sectionBounds, shortTitle, splitLines } from "../dsl/text";
import { L } from "../i18n";
import { QUIZ_GAP, quizCitationRanges, quizExcerpts } from "./quiz-sampling";
import { prepareQuizSource } from "./quiz-source";
import type { QuizExcerpt } from "./quiz-sources";

export type QuizScope = "selection" | "section" | "note" | "authored";

function quizScope(note: string, from: number, to: number, scope: QuizScope, name: string) {
	if (scope === "selection") {
		const selection = note.slice(from, to);
		const start = from + selection.length - selection.trimStart().length;
		const end = start + selection.trim().length;
		return {
			start, end, insertAt: glossAnchor(note, Math.max(start, end - 1)),
			topic: sectionBounds(note, start).title ?? name, label: L("Selection", "选区"), source: "the selected passage",
		};
	}
	if (scope === "section") {
		const section = sectionBounds(note, from);
		const topic = section.title ?? name;
		return { start: section.from, end: section.to, insertAt: section.to, topic, label: L("Section", "本节"), source: `the section "${topic}"` };
	}
	return {
		start: 0, end: note.length, insertAt: note.length, topic: name,
		label: scope === "authored" ? L("Follow-up material", "反馈与追问取材") : L("Note body", "笔记正文"), source: `the note "${name}"`,
	};
}

/** Attach each excerpt to a continuous piece of the original note, with its own heading and coordinates. */
function locateExcerpts(note: string, ranges: { from: number; to: number }[], name: string): QuizExcerpt[] {
	const lines = splitLines(note);
	const fenced = fencedLines(lines);
	const fmEnd = frontmatterEnd(lines);
	let heading = name;
	const headings = lines.map((line) => {
		const isHeading = line.n > fmEnd && !fenced[line.n] && headingLevel(line.text) > 0;
		if (isHeading) heading = shortTitle(line.text.replace(/^#+\s+/, "").trim(), 120);
		return { heading, isHeading };
	});
	const excerpts: QuizExcerpt[] = [];
	const addExcerpt = (from: number, to: number) => {
		const raw = note.slice(from, to);
		const text = raw.trim();
		if (!text) return;
		const start = from + raw.length - raw.trimStart().length;
		const last = start + text.length - 1;
		const firstLine = lineAt(lines, start);
		const lastLine = lineAt(lines, last);
		excerpts.push({
			id: `S${excerpts.length + 1}`, heading: headings[firstLine.n].heading, text,
			fromLine: firstLine.n + 1, fromCol: start - firstLine.from + 1,
			toLine: lastLine.n + 1, toCol: last - lastLine.from + 1,
		});
	};
	const addSection = (from: number, to: number) => {
		for (const part of quizCitationRanges(note.slice(from, to))) addExcerpt(from + part.from, from + part.to);
	};
	for (const range of ranges) {
		let start = range.from;
		for (let n = lineAt(lines, start).n + 1; n < lines.length && lines[n].from < range.to; n++) {
			if (headings[n].isHeading) {
				addSection(start, lines[n].from);
				start = lines[n].from;
			}
		}
		addSection(start, range.to);
	}
	return excerpts;
}

export function quizMaterial(note: string, from: number, to: number, scope: QuizScope, name: string) {
	const { start, end, insertAt, topic, label, source } = quizScope(note, from, to, scope, name);
	const clean = prepareQuizSource(note, start, end);
	const ranges = quizExcerpts(clean.text, clean.previousQuizzes);
	const excerpts = locateExcerpts(note, ranges.flatMap((r) => clean.originalRanges(r.from, r.to)), name);
	const material = ranges.map((r) => clean.text.slice(r.from, r.to)).join(QUIZ_GAP);
	const sampled = ranges.reduce((total, r) => total + r.to - r.from, 0) < clean.text.length;
	const locations = excerpts.map((r) => `${r.fromLine}:${r.fromCol}–${r.toLine}:${r.toCol}`).join(", ");
	const coverage = excerpts.length
		? L(`${label} · ${sampled ? "excerpts" : "full text"} · original line:column ${locations}`,
			`${label} · ${sampled ? "节选" : "全文"} · 原文行:列 ${locations}`)
		: L(`${label} · no source text`, `${label} · 取材范围内没有正文`);
	let selectionContext = "";
	if (scope === "selection" && excerpts.length && material.trim().length <= 80) {
		const paragraph = paragraphBounds(note, start);
		const context = prepareQuizSource(note, Math.max(paragraph.from, start - 360), Math.min(paragraph.to, end + 360)).text.trim();
		if (context !== material.trim()) selectionContext = context;
	}
	return { material, excerpts, coverage, topic, insertAt, selectionContext, scopeLabel: sampled ? `the supplied excerpts from ${source}` : source };
}
