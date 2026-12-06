import { fencedLines, splitLines } from "../dsl/text";
import { keptQuizRecords } from "./quiz-source";

const QUESTION = /^\*\*\d+\.\*\*[ \t]*/;
const ANSWER = /^\*(?:My answer|我的回答)[:：]\*[ \t]*/;
const SOURCE = /^(?:Sources?|出处|来源)[:：]/;
const MARK = /[ \t]([✓≈?])[ \t]*$/;
const BUDGET = 4000;

function clipped(text: string, limit: number): string {
	return text.length <= limit ? text : text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

/** Read the numbered turns of a kept quiz. The final verdict is written after the learner's answer. */
function missedTurns(record: string) {
	const body = record.split(/\r?\n/).slice(2).map((line) => line.replace(/^> ?/, ""));
	const fenced = fencedLines(splitLines(body.join("\n")));
	const misses: { previousQuestion: string; historicalLearnerAnswer: string; previousVerdict: "partly" | "reconsider" }[] = [];
	let question = -1;
	let answer = -1;
	for (let i = 0; i < body.length; i++) {
		if (!fenced[i] && QUESTION.test(body[i])) {
			question = i;
			answer = -1;
			continue;
		}
		if (question < 0) continue;
		if (answer < 0 && !fenced[i] && ANSWER.test(body[i])) answer = i;
		if (answer < 0) continue;
		const mark = MARK.exec(body[i]);
		const next = body[i + 1];
		if (!mark || (next?.trim() && !SOURCE.test(next) && !QUESTION.test(next))) continue;
		if (mark[1] !== "✓") {
			misses.push({
				previousQuestion: clipped(body.slice(question, answer).join("\n").replace(QUESTION, "").trim(), 500),
				historicalLearnerAnswer: clipped(body.slice(answer, i + 1).join("\n").replace(MARK, "").replace(ANSWER, "").trim(), 700),
				previousVerdict: mark[1] === "≈" ? "partly" : "reconsider",
			});
		}
		question = answer = -1;
	}
	return misses;
}

/** Optional review context. Records and learner answers stay separate from the source text used to grade them. */
export function quizMistakes(note: string): string {
	const records = keptQuizRecords(note).sort((a, b) => b.evidence.date.localeCompare(a.evidence.date) || b.from - a.from);
	const history: string[] = [];
	let remaining = BUDGET;
	for (const record of records) {
		const counts = record.evidence.counts;
		if (counts && !counts.partly && !counts.reconsider) continue;
		const turns = missedTurns(note.slice(record.from, record.to));
		// In older notes an ungraded answer can itself end in " ?". An ambiguous mark is not a reliable verdict.
		const detected = { partly: 0, reconsider: 0 };
		for (const turn of turns) detected[turn.previousVerdict]++;
		for (const turn of turns) {
			if (counts && detected[turn.previousVerdict] !== counts[turn.previousVerdict]) continue;
			const entry = JSON.stringify(turn).replaceAll("<", "\\u003c");
			const size = entry.length + (history.length ? 1 : 0);
			if (size > remaining) continue;
			history.push(entry);
			remaining -= size;
		}
	}
	return history.join("\n");
}
