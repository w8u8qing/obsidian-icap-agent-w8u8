import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { transcribeVideo } from "./local-transcription";
import { transcribeParaformer } from "./paraformer";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("./paraformer", () => ({ transcribeParaformer: vi.fn() }));
const sample = "1\n00:00:01,000 --> 00:00:04,000\n等式两边。\n";
const edited = sample.replace("等式两边。", "my captions");
let root: string, tools: string, video: string, sidecar: string;
let whisperArgs: string[];

beforeEach(async () => {
	spawn.mockReset();
	vi.mocked(transcribeParaformer).mockReset().mockResolvedValue(sample);
	whisperArgs = [];
	root = await mkdtemp(join(tmpdir(), "icap-transcribe-test-"));
	tools = join(root, "转写 工具");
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
			if (basename(exe).startsWith("whisper")) {
				whisperArgs = (await readFile(join(opts.cwd, "args.txt"), "utf8")).split("\n");
				await makeSrt(opts.cwd);
			}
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
	expect(spawn.mock.calls[1][1]).toEqual(["@args.txt"]);
	expect(whisperArgs).toEqual(["-m", join(tools, "ggml-small-q5_1.bin"), "-f", "audio.wav", "-l", "auto", "-osrt", "-of", "result"]);
	const [exe, args, opts] = spawn.mock.calls[0];
	expect(exe).toBe(join(tools, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"));
	expect(args).toContain(video);
	expect(args).not.toContain("apad=pad_dur=1");
	expect(opts).toMatchObject({ shell: false, windowsHide: true });
	await expect(stat(opts.cwd)).rejects.toMatchObject({ code: "ENOENT" });
});

it("prefers multilingual large-v3 when both models are installed", async () => {
	const large = join(tools, "ggml-large-v3.bin");
	await writeFile(large, "");
	mockTools((cwd) => writeFile(join(cwd, "result.srt"), sample));
	await transcribeVideo(video, tools);
	expect(whisperArgs).toContain(large);
});

it.each([
	{ folder: "课程", title: "初高衔接】1等式变形方法回顾", useParaformer: true },
	{ folder: "因式分解", title: "第一课", useParaformer: true },
	{ folder: "课程", title: "乘法公式练习", useParaformer: true },
	{ folder: "整式乘法", title: "复习", useParaformer: true },
	{ folder: "初高衔接数学", title: "圆与直线", useParaformer: false },
	{ folder: join("整式乘法", "单词练习"), title: "Lesson 1", useParaformer: false },
])("selects the installed engine for $folder/$title", async ({ folder, title, useParaformer }) => {
	const course = join(root, folder);
	await mkdir(course, { recursive: true });
	const para = join(root, "paraformer");
	await mkdir(para);
	for (const name of ["sherpa-onnx-vad-with-offline-asr.exe", "model.int8.onnx", "tokens.txt", "silero_vad.onnx"]) await writeFile(join(para, name), "");
	if (useParaformer) await rm(join(tools, process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli"));
	mockTools((cwd) => writeFile(join(cwd, "result.srt"), sample));
	const lesson = join(course, title + ".mp4");
	await transcribeVideo(lesson, tools);
	await transcribeVideo(lesson, tools);
	expect(await readFile(join(course, title + ".srt"), "utf8")).toBe(sample);
	const [, ffmpegArgs, { cwd }] = spawn.mock.calls[0];
	if (useParaformer) {
		expect(transcribeParaformer).toHaveBeenCalledTimes(1);
		expect(transcribeParaformer).toHaveBeenCalledWith(para, cwd, expect.any(Function), undefined);
		expect(spawn).toHaveBeenCalledTimes(1);
		expect(ffmpegArgs[ffmpegArgs.indexOf("-af") + 1]).toBe("apad=pad_dur=1");
	} else {
		expect(transcribeParaformer).not.toHaveBeenCalled();
		expect(ffmpegArgs).not.toContain("apad=pad_dur=1");
		expect(whisperArgs).toContain("auto");
	}
});

it("falls back to Whisper when the algebra engine is missing its VAD model", async () => {
	const para = join(root, "paraformer");
	await mkdir(para);
	for (const name of ["sherpa-onnx-vad-with-offline-asr.exe", "model.int8.onnx", "tokens.txt"]) await writeFile(join(para, name), "");
	mockTools((cwd) => writeFile(join(cwd, "result.srt"), sample));
	await transcribeVideo(join(root, "因式分解.mp4"), tools);
	expect(transcribeParaformer).not.toHaveBeenCalled();
	expect(spawn.mock.calls[0][1]).not.toContain("apad=pad_dur=1");
	expect(whisperArgs).toContain("auto");
});

it("preserves an existing lesson subtitle without starting either engine", async () => {
	await writeFile(join(root, "因式分解.srt"), edited);
	await transcribeVideo(join(root, "因式分解.mp4"), tools);
	expect(await readFile(join(root, "因式分解.srt"), "utf8")).toBe(edited);
	expect(spawn).not.toHaveBeenCalled();
	expect(transcribeParaformer).not.toHaveBeenCalled();
});

it("keeps a sidecar another writer supplies while Whisper runs", async () => {
	mockTools(async (cwd) => {
		await writeFile(join(cwd, "result.srt"), sample);
		await writeFile(sidecar, edited);
	});
	await transcribeVideo(video, tools);
	expect(await readFile(sidecar, "utf8")).toBe(edited);
	expect((await readdir(root)).filter((item) => item.startsWith(".icap-"))).toEqual([]);
});

it.each(["", "manually edited without timestamps"])("recovers a sidecar containing %j without overwriting it or rerunning transcription", async (invalid) => {
	await writeFile(sidecar, invalid);
	mockTools((cwd) => writeFile(join(cwd, "result.srt"), sample));
	const onTranscribe = vi.fn();
	const recovery = video + ".icap.srt";
	await expect(transcribeVideo(video, tools, undefined, onTranscribe)).resolves.toBe(recovery);
	await expect(transcribeVideo(video, tools, undefined, onTranscribe)).resolves.toBe(recovery);
	expect(await readFile(sidecar, "utf8")).toBe(invalid);
	expect(await readFile(recovery, "utf8")).toBe(sample);
	expect(onTranscribe).toHaveBeenCalledTimes(1);
});

it("recovers when an unusable sidecar is created during transcription", async () => {
	mockTools(async (cwd) => {
		await writeFile(join(cwd, "result.srt"), sample);
		await writeFile(sidecar, "unfinished work");
	});
	await expect(transcribeVideo(video, tools)).resolves.toBe(video + ".icap.srt");
	expect(await readFile(sidecar, "utf8")).toBe("unfinished work");
	expect(await readFile(video + ".icap.srt", "utf8")).toBe(sample);
});

it("reports an occupied recovery path and preserves both files", async () => {
	await writeFile(sidecar, "first");
	await writeFile(video + ".icap.srt", "second");
	await expect(transcribeVideo(video, tools)).rejects.toThrow("Rename or move");
	expect(spawn).not.toHaveBeenCalled();
	expect(await readFile(sidecar, "utf8")).toBe("first");
	expect(await readFile(video + ".icap.srt", "utf8")).toBe("second");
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
