import { ASK_LANG, LEGACY_ASK_LANG, parseAskSource, parseEvidenceComment, type Evidence } from "../dsl/blocks";
import { frontmatterEnd, splitLines } from "../dsl/text";

interface Range { from: number; to: number }

const FENCE = /^[ \t]*(`{3,}|~{3,})([^\r\n]*)/;
const PRACTICE = /^>\s*\[!practice\][+-]?\s*(.*)/i;
const LEGACY_TITLE = /^(?:Understanding check|理解检验)\s+—\s+/;
const CALLOUT = /^>\s*\[![^\]]+\]/;

/** The offsets follow splitLines: the end points to the LF, or to the end of the file. */
function* sourceExclusions(note: string): Generator<Range & { quiz: boolean; evidence?: Evidence }> {
	const lines = splitLines(note);
	const properties = frontmatterEnd(lines);
	if (properties >= 0) yield { from: 0, to: lines[properties].to, quiz: false };

	for (let i = properties + 1; i < lines.length; i++) {
		const line = lines[i].text;
		const fence = line.match(FENCE);
		if (fence && !(fence[1][0] === "`" && fence[2].includes("`"))) {
			// Skip ordinary fences as a unit: their examples can contain ICAP markers.
			const delimiter = fence[1];
			const close = new RegExp(`^[ \\t]*${delimiter[0]}{${delimiter.length},}[ \\t]*\\r?$`);
			let j = i + 1;
			while (j < lines.length && !close.test(lines[j].text)) j++;
			const lang = fence[2].trim().split(/\s+/, 1)[0];
			if (lang === ASK_LANG || lang === LEGACY_ASK_LANG) {
				const source = parseAskSource(note.slice(lines[i].to + 1, lines[j]?.from ?? note.length));
				const quiz = Boolean(source.id) && source.kind === "quiz" && !/^(yes|true)$/i.test(source.header?.authored ?? "");
				yield { from: lines[i].from, to: lines[Math.min(j, lines.length - 1)].to, quiz };
			}
			i = j;
			continue;
		}

		const title = line.match(PRACTICE)?.[1];
		if (title === undefined) continue;
		const evidence = i ? parseEvidenceComment(lines[i - 1].text) : null;
		const marked = evidence?.kind === "quiz";
		if (!marked && !LEGACY_TITLE.test(title)) continue;
		let j = i + 1;
		while (j < lines.length && lines[j].text.startsWith(">") && !CALLOUT.test(lines[j].text)) j++;
		yield { from: lines[marked ? i - 1 : i].from, to: lines[j - 1].to, quiz: true, evidence: marked ? evidence : undefined };
		i = j - 1;
	}
}

/** Only kept quizzes with a validated evidence marker, in note order. */
export function keptQuizRecords(note: string): (Range & { evidence: Evidence })[] {
	const records: (Range & { evidence: Evidence })[] = [];
	for (const { from, to, evidence } of sourceExclusions(note)) {
		if (evidence) records.push({ from, to: note[to - 1] === "\r" ? to - 1 : to, evidence });
	}
	return records;
}

/** Read the containing Markdown structures even for a selection that starts inside one. */
export function prepareQuizSource(note: string, from: number, to: number) {
	const runs: (Range & { cleanFrom: number })[] = [];
	let cursor = Math.max(0, from);
	const end = Math.min(note.length, to);
	let length = 0;
	let previousQuizzes = 0;

	function retain(until: number) {
		if (until <= cursor) return;
		runs.push({ from: cursor, to: until, cleanFrom: length });
		length += until - cursor;
		cursor = until;
	}

	for (const block of sourceExclusions(note)) {
		// Quizzes opened from a selection or section can be saved outside it. Rotate per note.
		if (block.quiz) previousQuizzes++;
		const stop = Math.min(end, block.to + 1);
		if (block.from >= end || stop <= cursor) continue;
		retain(Math.max(cursor, block.from));
		cursor = stop;
	}
	retain(end);

	return {
		text: runs.map((r) => note.slice(r.from, r.to)).join(""),
		previousQuizzes,
		originalRanges(start: number, stop: number): Range[] {
			const spans: Range[] = [];
			for (const run of runs) {
				if (run.cleanFrom >= stop) break;
				const offset = run.from - run.cleanFrom;
				const left = Math.max(run.from, start + offset);
				const right = Math.min(run.to, stop + offset);
				if (left < right) spans.push({ from: left, to: right });
			}
			return spans;
		},
	};
}
