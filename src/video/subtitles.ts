import type { App, TFile } from "obsidian";

export interface ClipSubtitles {
	status: "ok" | "missing" | "empty" | "invalid" | "error";
	path: string;
	start: number;
	end: number;
	/** Plain text for display and quotation, never HTML. */
	text: string;
}

export function clipTimestamp(seconds: number): string {
	const whole = Math.floor(Math.max(0, seconds));
	const hours = Math.floor(whole / 3600);
	const minutes = Math.floor(whole / 60) % 60;
	const pad = (n: number) => String(n).padStart(2, "0");
	return (hours ? `${hours}:` : "") + `${pad(minutes)}:${pad(whole % 60)}`;
}

function srtSeconds(stamp: string): number {
	const match = /^(\d+):([0-5]\d):([0-5]\d)[,.](\d{1,3})$/.exec(stamp);
	if (!match) return NaN;
	return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4].padEnd(3, "0")) / 1000;
}

function* subtitleCues(srt: string, start: number, end: number) {
	for (const block of srt.replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*\n/)) {
		const lines = block.trim().split("\n");
		const timing = /^\d+$/.test(lines[0].trim()) ? 1 : 0;
		// Some SRT files append X1/Y1 placement fields after the ending time.
		const range = /^(\S+)\s*-->\s*(\S+)(?:\s.*)?$/.exec(lines[timing]?.trim() ?? "");
		if (!range) continue;
		const from = srtSeconds(range[1]);
		const to = srtSeconds(range[2]);
		if (!(to > from && to > start && from < end)) continue;
		const text = lines.slice(timing + 1).join(" ").replace(/<\/?(?:i|b|u|s|font)(?:\s+[^>]*)?>/gi, "").replace(/\s+/g, " ").trim();
		if (text) yield { from, text };
	}
}

export function hasSubtitleCues(srt: string): boolean {
	return !subtitleCues(srt, 0, Infinity).next().done;
}

export function subtitleExcerpt(srt: string, start: number, end: number): string {
	const cues = [...subtitleCues(srt, start, end)];
	return cues.sort((a, b) => a.from - b.from).map((cue) => `[${clipTimestamp(cue.from)}] ${cue.text}`).join("\n");
}

export function recoverySubtitlePath(videoPath: string): string {
	return videoPath + ".icap.srt";
}

/** Read the video's sidecar even if Obsidian does not index the SRT extension. */
export async function readClipSubtitles(app: App, video: TFile, seconds: number, duration = Infinity): Promise<ClipSubtitles> {
	const stem = video.path.slice(0, -(video.extension.length + 1));
	const start = Math.max(0, seconds - 30);
	const end = Math.min(seconds + 30, Number.isFinite(duration) && duration > 0 ? duration : Infinity);
	const result: ClipSubtitles = { path: stem + ".srt", status: "missing", start, end, text: "" };
	const adapter = app.vault.adapter;
	try {
		for (const candidate of [result.path, recoverySubtitlePath(video.path)]) {
			let path = candidate;
			if (!(await adapter.exists(path))) {
				const sibling = video.parent?.children.find((file) => file.path.slice(0, -4) === candidate.slice(0, -4) && file.path.slice(-4).toLowerCase() === ".srt");
				if (!sibling) continue;
				path = sibling.path;
			}
			result.path = path;
			const srt = await adapter.read(path);
			result.text = subtitleExcerpt(srt, start, end);
			if (result.text || hasSubtitleCues(srt)) {
				result.status = result.text ? "ok" : "empty";
				break;
			}
			result.status = "invalid";
		}
	} catch {
		result.status = "error";
	}
	return result;
}
