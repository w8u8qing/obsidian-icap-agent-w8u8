import { describe, expect, it, vi } from "vite-plus/test";
import type { App } from "obsidian";
import { openQuizSourceLink } from "./quiz-navigation";

vi.mock("obsidian", () => ({ MarkdownView: class {}, Notice: class {} }));

function workspace(mode: "source" | "preview") {
	const file = { path: "Lesson.md", extension: "md" };
	const view = {
		file, getMode: () => mode, setEphemeralState: vi.fn(),
		editor: {
			getValue: () => "Draft\nNew paragraph\nAnchor",
			offsetToPos: (offset: number) => ({ line: 2, ch: offset - 20 }),
			setCursor: vi.fn(), scrollIntoView: vi.fn(),
		},
	};
	const cachedRead = vi.fn(async () => "Saved\nAnchor");
	const app = { workspace: { getActiveViewOfType: () => view }, vault: { getFileByPath: () => file, cachedRead } } as unknown as App;
	return { app, view, cachedRead };
}

describe("opening a kept quiz citation", () => {
	const params = { path: "Lesson.md", anchor: "Anchor", line: "1", col: "1" };

	it("locates moved text in the live editor, including unsaved edits", async () => {
		const { app, view, cachedRead } = workspace("source");
		await openQuizSourceLink(app, params);
		expect(view.editor.setCursor).toHaveBeenCalledWith({ line: 2, ch: 0 });
		expect(view.editor.scrollIntoView).toHaveBeenCalledOnce();
		expect(cachedRead).not.toHaveBeenCalled();
	});

	it("scrolls the reading view using positions in the saved source", async () => {
		const { app, view } = workspace("preview");
		await openQuizSourceLink(app, params);
		expect(view.setEphemeralState).toHaveBeenCalledWith({ line: 1 });
		expect(view.editor.setCursor).not.toHaveBeenCalled();
	});

	it("ignores invalid coordinates and leaves changed material at its current position", async () => {
		const { app, view } = workspace("source");
		await openQuizSourceLink(app, { ...params, line: "-2" });
		await openQuizSourceLink(app, { ...params, anchor: "Removed" });
		expect(view.editor.scrollIntoView).not.toHaveBeenCalled();
	});
});
