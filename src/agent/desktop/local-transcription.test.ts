import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { transcribeVideo } from "./local-transcription";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn }));
const sample = "1\n00:00:01,000 --> 00:00:04,000\n等式两边。\n";
let root: string, tools: string, video: string, sidecar: string;

beforeEach(async () => {
	spawn.mockReset();
	root = await mkdtemp(join(tmpdir(), "icap-transcribe-test-"));
	tools = join(root, "tools");
	video = join(root, "A & B 第1课.mp4");
	sidecar = join(root, "A & B 第1课.srt");
	await mkdir(tools);
	for (const name of ["ggml-small-q5_1.bin", ...(process.platform === "win32" ? ["ffmpeg.exe", "whisper-cli.exe"] : ["ffmpeg", "whisper-cli"])]) {
		await writeFile(join(tools, name), "");
	}
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function mockTools(makeSrt: (cwd: string) => Promise<void>) {
	spawn.mockImplementation((exe: string, _args: string[], opts: { cwd: string }) => {
		const child = Object.assign(new EventEmitter(), { stderr: new PassThrough() });
		setImmediate(async () => {
			if (basename(exe).startsWith("whisper")) await makeSrt(opts.cwd);
			child.emit("close", 0);
		});
		return child;
	});
}

it("produces a complete same-name SRT through two local processes and reuses it next time", async () => {
	mockTools((cwd) => writeFile(join(cwd, "result.srt"), sample));
	await transcribeVideo(video, tools);
	await transcribeVideo(video, tools);
	expect(await readFile(sidecar, "utf8")).toBe(sample);
	expect(spawn).toHaveBeenCalledTimes(2);
	const [exe, args, opts] = spawn.mock.calls[0];
	expect(exe).toBe(join(tools, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"));
	expect(args).toContain(video);
	expect(opts).toMatchObject({ shell: false, windowsHide: true });
	await expect(stat(opts.cwd)).rejects.toMatchObject({ code: "ENOENT" });
});

it("keeps a sidecar another writer supplies while Whisper runs", async () => {
	mockTools(async (cwd) => {
		await writeFile(join(cwd, "result.srt"), sample);
		await writeFile(sidecar, "my captions");
	});
	await transcribeVideo(video, tools);
	expect(await readFile(sidecar, "utf8")).toBe("my captions");
	expect((await readdir(root)).filter((item) => item.startsWith(".icap-"))).toEqual([]);
});

it("publishes nothing after an abort or an empty transcript; a retry is possible", async () => {
	const controller = new AbortController();
	mockTools(async (cwd) => {
		await writeFile(join(cwd, "result.srt"), sample);
		controller.abort();
	});
	await expect(transcribeVideo(video, tools, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
	await expect(stat(sidecar)).rejects.toMatchObject({ code: "ENOENT" });
	mockTools((cwd) => writeFile(join(cwd, "result.srt"), ""));
	await expect(transcribeVideo(video, tools)).rejects.toThrow("No speech");
	await expect(stat(sidecar)).rejects.toMatchObject({ code: "ENOENT" });
});
