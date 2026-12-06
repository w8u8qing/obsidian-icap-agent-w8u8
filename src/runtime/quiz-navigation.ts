import { MarkdownView, Notice, type App } from "obsidian";
import { L } from "../i18n";
import { lineAt, splitLines } from "../dsl/text";
import { quizSourcePosition, type QuizSourceAnchor } from "./quiz-sources";

type JumpTarget = Pick<QuizSourceAnchor, "anchor" | "fromLine" | "fromCol">;

export async function jumpToQuizSource(app: App, path: string, source: JumpTarget): Promise<void> {
	const file = app.vault.getFileByPath(path);
	if (file?.extension !== "md") {
		new Notice(L("The source note could not be found.", "找不到原笔记。"));
		return;
	}
	let view = app.workspace.getActiveViewOfType(MarkdownView);
	if (view?.file?.path !== path) {
		const leaf = app.workspace.getLeaf(false);
		await leaf.openFile(file);
		view = leaf.view instanceof MarkdownView ? leaf.view : null;
	}
	if (!view) return;
	const editing = view.getMode() === "source";
	const text = editing ? view.editor.getValue() : await app.vault.cachedRead(file);
	const offset = quizSourcePosition(text, source);
	if (offset === null) {
		new Notice(L("The source passage changed or has multiple matches.", "原文已变更或有多个匹配位置。"));
		return;
	}
	if (editing) {
		const pos = view.editor.offsetToPos(offset);
		view.editor.setCursor(pos);
		view.editor.scrollIntoView({ from: pos, to: pos }, true);
	} else {
		view.setEphemeralState({ line: lineAt(splitLines(text), offset).n });
	}
}

export async function openQuizSourceLink(app: App, params: Record<string, string>): Promise<void> {
	const { anchor, path, line, col } = params;
	const fromLine = Number(line);
	const fromCol = Number(col);
	if (!path || !anchor || anchor.length > 120 || !Number.isSafeInteger(fromLine) || fromLine < 1 || !Number.isSafeInteger(fromCol) || fromCol < 1) return;
	await jumpToQuizSource(app, path, { anchor, fromLine, fromCol });
}
