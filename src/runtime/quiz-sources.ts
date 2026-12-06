import { L } from "../i18n";
import { splitLines } from "../dsl/text";
import { prepareQuizSource } from "./quiz-source";

interface QuizLocation {
	id: string;
	heading: string;
	/** One-based, inclusive coordinates in the note before the quiz was inserted. */
	fromLine: number;
	fromCol: number;
	toLine: number;
	toCol: number;
}

export interface QuizExcerpt extends QuizLocation {
	text: string;
}

export interface QuizSourceAnchor extends QuizLocation {
	/** Short literal prefix to locate the source again after editing the note. */
	anchor: string;
}

export function quizSourceAnchor({ text, ...location }: QuizExcerpt): QuizSourceAnchor {
	return { ...location, anchor: text.slice(0, 120).replace(/[\uD800-\uDBFF]$/, "") };
}

/** Keep only supplied source IDs; a question with no valid citation remains unattributed. */
export function citedQuizIds(input: unknown, sources: QuizSourceAnchor[]): string[] | undefined {
	if (!Array.isArray(input)) return undefined;
	const ids = sources.filter((source) => input.includes(source.id)).map((source) => source.id);
	return ids.length ? ids : undefined;
}

export function quizSourcePosition(text: string, source: Pick<QuizSourceAnchor, "anchor" | "fromLine" | "fromCol">): number | null {
	if (!source.anchor) return null;
	// A kept answer or citation URL can repeat the anchor. Search the original study material only.
	const clean = prepareQuizSource(text, 0, text.length);
	const spans = clean.originalRanges(0, clean.text.length);
	const line = splitLines(text)[source.fromLine - 1];
	if (line && source.fromCol >= 1 && source.fromCol <= line.text.length + 1) {
		const at = line.from + source.fromCol - 1;
		if (spans.some((r) => r.from <= at && at + source.anchor.length <= r.to) && text.startsWith(source.anchor, at)) return at;
	}
	let found: number | null = null;
	for (const span of spans) {
		const body = text.slice(span.from, span.to);
		const at = body.indexOf(source.anchor);
		if (at < 0) continue;
		if (found !== null || body.indexOf(source.anchor, at + 1) >= 0) return null;
		found = span.from + at;
	}
	return found;
}

export function quizSourceLabel(source: QuizLocation): string {
	const place = `${source.fromLine}:${source.fromCol}–${source.toLine}:${source.toCol}`;
	return [source.id, source.heading, place].filter(Boolean).join(" · ");
}

/** Count the supplied excerpts actually cited by questions, including repeat follow-ups once. */
export function quizSourceReceipt(sources: QuizSourceAnchor[] | undefined, turns: { sourceIds?: string[] }[]): string {
	if (!sources?.length) return "";
	const cited = new Set(turns.flatMap((turn) => turn.sourceIds ?? []));
	const count = sources.filter((source) => cited.has(source.id)).length;
	return L(`Questions cited ${count} of ${sources.length} supplied excerpts.`, `题目已引用本轮 ${sources.length} 个取材片段中的 ${count} 个。`);
}

export function quizSourceMarkdown(source: QuizSourceAnchor, path: string, vault: string): string {
	const params = new URLSearchParams({ path, line: String(source.fromLine), col: String(source.fromCol), anchor: source.anchor });
	if (vault) params.set("vault", vault);
	const label = quizSourceLabel(source).replace(/[\r\n]+/g, " ").replace(/[\\[\]*_`<>]/g, "\\$&");
	return `[${label}](obsidian://icap-quiz-source?${params.toString()})`;
}
