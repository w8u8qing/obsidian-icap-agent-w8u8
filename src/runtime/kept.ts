/**
 * What a settled block leaves in the note (FORMAT.md), as Markdown. Pure: the runtime writes it, and the
 * docs site shows it.
 */
import { L } from "../i18n";
import { calloutBlock, evidenceCallout, isoDate, requestRecord, verdictGlyph } from "../dsl/blocks";
import { quizSourceMarkdown, quizSourceReceipt } from "./quiz-sources";
import { answerText } from "./transcript";
import type { Artifact, AskBlock } from "./state.svelte";

/** A request block's conversation as rounds: each request with the reply it got. Commands are not part of it. */
export function roundsOf(block: { turns: AskBlock["turns"]; summary: string }): { request: string; reply: string }[] {
	const rounds: { request: string; reply: string }[] = [];
	const append = (text: string) => {
		const s = text.trim();
		if (!s || !rounds.length) return;
		const last = rounds[rounds.length - 1];
		last.reply = last.reply ? `${last.reply}\n\n${s}` : s;
	};
	for (const t of block.turns) {
		if (t.control) continue;
		if (t.request) rounds.push({ request: t.answer?.text ?? "", reply: "" });
		if (t.reply) append(t.reply);
	}
	append(block.summary);
	return rounds;
}

/** A request block as it stays in the note: each request with its reply, and the files touched. */
function requestMarkdown(block: AskBlock, artifacts: Artifact[]): string {
	const record = requestRecord(block.topic, roundsOf(block), artifacts);
	if (!block.clip) return record;
	// Indented code keeps arbitrary subtitle text literal when Obsidian renders the record.
	const lines = (block.clip.source + "\n" + block.clip.excerpt).split("\n").map((line) => ">     " + line);
	return record + "\n\n> [!quote]- " + L("Video reference", "视频片段出处") + "\n> ![[" + block.clip.framePath + "]]\n>\n" + lines.join("\n");
}

/**
 * What a settled block leaves in the note (FORMAT.md). Recalls, checks and quizzes carry their
 * evidence — the kept date and the verdict — in the callout title and in a comment above it, so
 * the note itself is the learning record. `date` is the day of keeping; the turns have no clock.
 */
export function keptMarkdown(block: AskBlock, artifacts: Artifact[] = [], date = isoDate(), vault = ""): string {
	if (block.kind === "request") return requestMarkdown(block, artifacts);
	const summary = block.summary.trim();
	const verdict = [...block.turns].reverse().find((t) => t.verdict)?.verdict;
	const title = (k: string) => `${k} — ${block.topic}`;
	if (block.kind === "recall") {
		const finalWords =
			block.turns.find((t) => t.final && t.answer?.text)?.answer?.text?.trim() ??
			[...block.turns].reverse().find((t) => (t.revise || block.turns.indexOf(t) === 0) && t.answer?.text)?.answer?.text?.trim() ??
			"";
		const parts = [finalWords];
		const fb = summary || block.turns.map((t) => t.feedback).filter(Boolean).join("\n\n");
		if (fb) parts.push(evidenceCallout("feedback", block.topic, { kind: "recall", id: block.id, date, verdict, topic: block.topic, paragraphs: finalWords ? finalWords.split(/\n[ \t]*\n/).filter((p) => p.trim()).length : undefined }, fb));
		return parts.filter(Boolean).join("\n\n");
	}
	if (block.kind === "check") {
		const fb = summary || block.turns.map((t) => t.feedback).filter(Boolean).join("\n\n");
		return evidenceCallout("feedback", block.topic, { kind: "check", id: block.id, date, verdict, topic: block.topic }, fb || L("Checked.", "已检查。"));
	}
	if (block.kind === "quiz") {
		const lines: string[] = [];
		const counts = { holds: 0, partly: 0, reconsider: 0 };
		block.turns.forEach((t, i) => {
			if (!t.answer) return;
			if (t.verdict) counts[t.verdict]++;
			lines.push(`**${i + 1}.** ${t.question.trim()}`);
			lines.push(`*${L("My answer", "我的回答")}:* ${answerText(t)}${t.verdict ? ` ${verdictGlyph(t.verdict)}` : ""}`);
			const sources = block.quizExcerpts?.filter((source) => t.sourceIds?.includes(source.id)) ?? [];
			if (sources.length) lines.push(L("Sources: ", "出处：") + sources.map((source) => quizSourceMarkdown(source, block.notePath, vault)).join(" · "));
			lines.push("");
		});
		if (summary) lines.push(summary);
		if (block.quizSource) lines.push("", block.quizSource);
		const answered = block.turns.filter((turn) => turn.answer);
		const receipt = quizSourceReceipt(block.quizExcerpts, answered);
		if (receipt) {
			lines.push("", receipt);
			const cited = new Set(answered.flatMap((turn) => turn.sourceIds ?? []));
			const uncited = block.quizExcerpts.filter((source) => !cited.has(source.id));
			if (uncited.length) lines.push(L("Uncited: ", "未引用：") + uncited.map((s) => `${s.id} (${s.fromLine}:${s.fromCol})`).join(", "));
		}
		return evidenceCallout("practice", title(L("Understanding check", "理解检验")), { kind: "quiz", id: block.id, date, counts, topic: block.topic }, lines.join("\n").trim());
	}
	return summary ? calloutBlock("note", block.topic, summary) : "";
}
