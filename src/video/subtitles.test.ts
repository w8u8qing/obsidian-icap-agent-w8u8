import type { App, TFile } from "obsidian";
import { expect, it } from "vite-plus/test";
import { clipTimestamp, readClipSubtitles, subtitleExcerpt } from "./subtitles";

it("quotes overlapping cues in order, including a cue starting before the window", () => {
	const srt = [
		"1\n01:00:00,000 --> 01:00:05,000\nbefore",
		"2\n01:00:08,200 --> 01:00:13,000\n<i>x < 3</i>\n下一步",
		"3\n01:00:02,000 --> 01:00:07,000 X1:0 X2:1\nstart",
		"4\n01:00:12,000 --> 01:00:16,000\nafter",
		"5\n01:00:06,000 --> invalid\nignore",
	].join("\n\n");
	expect(subtitleExcerpt("\uFEFF" + srt.replaceAll("\n", "\r\n"), 3605, 3612)).toBe("[1:00:02] start\n[1:00:08] x < 3 下一步");
	expect(clipTimestamp(511.8)).toBe("08:31");
});

it("uses the matching sidecar in the video folder and reports missing, empty, or unreadable excerpts", async () => {
	const video = { path: "课.程/第1讲.v2.MP4", extension: "MP4", parent: { children: [] } } as unknown as TFile;
	const path = "课.程/第1讲.v2.srt";
	const files = new Map<string, string>();
	let unreadable = false;
	const app = { vault: { adapter: {
		exists: async (p: string) => files.has(p),
		read: async (p: string) => {
			if (unreadable) throw Error("read failed");
			return files.get(p);
		},
	} } } as unknown as App;
	expect(await readClipSubtitles(app, video, 4, 20)).toEqual({ path, status: "missing", start: 0, end: 20, text: "" });
	files.set(path, "1\n00:01:05,000 --> 00:01:07,000\n概念");
	expect((await readClipSubtitles(app, video, 4)).status).toBe("empty");
	expect(await readClipSubtitles(app, video, 95)).toMatchObject({ status: "ok", start: 65, end: 125, text: "[01:05] 概念" });
	unreadable = true;
	expect((await readClipSubtitles(app, video, 95)).status).toBe("error");
});
