import { headingLevel, splitLines } from "../dsl/text";

const BUDGET = 12000;
export const QUIZ_GAP = "\n\n[…]\n\n";
const FENCE = /^\s*(`{3,}|~{3,})/;

interface Range { from: number; to: number }
interface Block extends Range { atomic: boolean }

/** Paragraph ends are preferred cut points. Code fences and display math stay together when they fit. */
function markdownSections(text: string): Block[][] {
	const lines = splitLines(text);
	const sections: Block[][] = [];
	let blocks: Block[] = [];
	let hasBody = false;
	for (let i = 0; i < lines.length;) {
		const line = lines[i];
		const heading = headingLevel(line.text) > 0;
		if (heading && hasBody) {
			sections.push(blocks);
			blocks = [];
			hasBody = false;
		}
		const fence = line.text.match(FENCE)?.[1];
		const math = line.text.trimStart().startsWith("$$");
		let next = i + 1;
		if (fence) {
			const close = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
			while (next < lines.length) {
				if (close.test(lines[next++].text)) break;
			}
		} else if (math && !line.text.trim().slice(2).includes("$$")) {
			while (next < lines.length) {
				if (lines[next++].text.includes("$$")) break;
			}
		} else if (!math) {
			while (next < lines.length) {
				const following = lines[next].text;
				if (!following.trim() || FENCE.test(following) || headingLevel(following) || following.trimStart().startsWith("$$")) break;
				next++;
			}
		}
		if ((!heading && line.text.trim()) || next > i + 1) hasBody = true;
		while (next < lines.length && !lines[next].text.trim()) next++;
		const to = lines[next]?.from ?? text.length;
		if (to > line.from) blocks.push({ from: line.from, to, atomic: !!fence || math });
		i = next;
	}
	if (blocks.length) sections.push(blocks);
	return sections;
}

/** Split an oversized paragraph near a line or sentence end before falling back to a word or code point. */
function textCut(text: string, from: number, limit: number) {
	const left = Math.max(from, limit - Math.min(160, Math.floor((limit - from) / 3)));
	const tail = text.slice(left, limit);
	const newline = tail.lastIndexOf("\n");
	if (newline >= 0) return left + newline + 1;
	let wordEnd = 0;
	for (let i = limit - 1; i >= left; i--) {
		if (/[。！？]/.test(text[i]) || (/[.!?]/.test(text[i]) && /\s/.test(text[i + 1]))) return i + 1;
		if (!wordEnd && /\s/.test(text[i])) wordEnd = i + 1;
	}
	if (wordEnd) return wordEnd;
	return /[\uD800-\uDBFF]/.test(text.charAt(limit - 1)) && /[\uDC00-\uDFFF]/.test(text.charAt(limit)) ? limit - 1 : limit;
}

function passages(text: string, blocks: Block[], target: number): Range[] {
	const result: Range[] = [];
	const end = blocks[blocks.length - 1].to;
	let blockIndex = 0;
	for (let from = blocks[0].from; from < end;) {
		let to = Math.min(from + target, end);
		if (to < end) {
			while (blocks[blockIndex].to < to) blockIndex++;
			const block = blocks[blockIndex];
			if (to < block.to) {
				if (block.atomic && block.to - block.from <= BUDGET) {
					// Include a short heading before a whole formula, provided both still fit in one round.
					to = block.from > from + target / 3 || block.to - from > BUDGET ? block.from : block.to;
				} else if (block.from >= from + target / 2) {
					to = block.from;
				} else {
					to = textCut(text, from, to);
				}
			}
		}
		result.push({ from, to });
		from = to;
	}
	return result;
}

/** Subdivide a continuous source run into citable passages without omitting any text. */
export function quizCitationRanges(text: string): Range[] {
	if (!text.length) return [];
	const target = 1200;
	if (text.length <= target) return [{ from: 0, to: text.length }];
	return markdownSections(text).flatMap(blocks => passages(text, blocks, target));
}

/** Beginning, end, then the midpoints of successively smaller gaps. */
function spread<T>(items: T[]): T[] {
	if (items.length <= 2) return items;
	const ordered = [items[0], items[items.length - 1]];
	const gaps = [[1, items.length - 2]];
	for (let i = 0; i < gaps.length; i++) {
		const [lo, hi] = gaps[i];
		const mid = Math.floor((lo + hi) / 2);
		ordered.push(items[mid]);
		if (lo < mid) gaps.push([lo, mid - 1]);
		if (mid < hi) gaps.push([mid + 1, hi]);
	}
	return ordered;
}

/** All quiz scopes share this source budget. Consecutive rounds visit fresh passages before cycling. */
export function quizExcerpts(text: string, round = 0): Range[] {
	if (!text.length) return [];
	if (text.length <= BUDGET) return [{ from: 0, to: text.length }];
	const sections = markdownSections(text);
	// Leave room for the beginning and conclusion of each section when practical.
	const target = Math.max(240, Math.min(900, Math.floor(BUDGET / (sections.length * 2)) - QUIZ_GAP.length));
	let active = spread(sections).map(blocks => spread(passages(text, blocks, target)));
	const pages: Range[][] = [[]];
	let used = 0;
	for (let i = 0; active.length; i++) {
		const more: Range[][] = [];
		for (const group of active) {
			const range = group[i];
			const length = range.to - range.from;
			if (used && used + QUIZ_GAP.length + length > BUDGET) {
				pages.push([]);
				used = 0;
			}
			pages[pages.length - 1].push(range);
			used += (used ? QUIZ_GAP.length : 0) + length;
			if (i + 1 < group.length) more.push(group);
		}
		active = more;
	}

	const page = (round >>> 0) % pages.length;
	const chosen = [...pages[page]];
	// A final, short round still starts with its unseen passages, then borrows earlier material if it fits.
	let remaining = BUDGET - chosen.reduce((sum, r) => sum + r.to - r.from + QUIZ_GAP.length, -QUIZ_GAP.length);
	for (let step = 1; step < pages.length && remaining > QUIZ_GAP.length; step++) {
		for (const range of pages[(page + step) % pages.length]) {
			const cost = range.to - range.from + QUIZ_GAP.length;
			if (cost <= remaining) {
				chosen.push(range);
				remaining -= cost;
			}
		}
	}
	const merged: Range[] = [];
	for (const range of chosen.sort((a, b) => a.from - b.from)) {
		const previous = merged.at(-1);
		if (previous?.to === range.from) previous.to = range.to;
		else merged.push({ ...range });
	}
	return merged;
}
