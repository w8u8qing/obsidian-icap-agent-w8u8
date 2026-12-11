import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
const ffmpeg = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";

beforeEach(async () => {
	spawn.mockReset();
	vi.mocked(transcribeParaformer).mockReset().mockResolvedValue(sample);
	root = await mkdtemp(join(tmpdir(), "icap-transcribe-test-"));
	tools = join(root, "转写 工具");
	video = join(root, "概率与随机变量 A & B.mp4");
	sidecar = join(root, "概率与随机变量 A & B.srt");
	await mkdir(tools);
	await writeFile(join(tools, ffmpeg), "");
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function mockTools(duringInference?: () => Promise<void>) {
	spawn.mockImplementation(() => {
		const child = Object.assign(new EventEmitter(), { stderr: new PassThrough() });
		setImmediate(() => child.emit("close", 0));
		return child;
	});
	if (duringInference) vi.mocked(transcribeParaformer).mockImplementation(async () => {
		await duringInference();
		return sample;
	});
}

it.each(["auto", "paraformer"] as const)("uses the GPU adapter for statistics lessons with %s", async (engine) => {
	mockTools();
	const models = join(root, "第二版");
	await expect(transcribeVideo(video, tools, undefined, undefined, { engine, modelDirectory: models })).resolves.toBe(sidecar);
	await transcribeVideo(video, tools);
	expect(await readFile(sidecar, "utf8")).toBe(sample);
	expect(spawn).toHaveBeenCalledTimes(1);
	const [exe, args, opts] = spawn.mock.calls[0];
	expect(exe).toBe(join(tools, ffmpeg));
	expect(args).toContain(video);
	expect(opts).toMatchObject({ shell: false, windowsHide: true });
	expect(transcribeParaformer).toHaveBeenCalledExactlyOnceWith(tools, models, opts.cwd, expect.any(Function), undefined);
	await expect(stat(opts.cwd)).rejects.toMatchObject({ code: "ENOENT" });
});

it("runs each comparison afresh and keeps both subtitle candidates intact", async () => {
	mockTools();
	await writeFile(sidecar, edited);
	await writeFile(video + ".icap.srt", "unfinished");
	const compare = () => transcribeVideo(video, tools, undefined, undefined, { comparison: true });
	const [first, second] = await Promise.all([compare(), compare()]);
	expect(first).not.toBe(second);
	expect(dirname(dirname(first))).toBe(join(root, "ICAP-ASR", "概率与随机变量 A & B.mp4"));
	expect(await readFile(first, "utf8")).toBe(sample);
	expect(await readFile(second, "utf8")).toBe(sample);
	expect(transcribeParaformer).toHaveBeenCalledTimes(2);
	expect(await readFile(sidecar, "utf8")).toBe(edited);
	expect(await readFile(video + ".icap.srt", "utf8")).toBe("unfinished");
});

it("propagates GPU failure without trying another backend or publishing a comparison", async () => {
	mockTools();
	vi.mocked(transcribeParaformer).mockRejectedValue(new Error("CUDA unavailable"));
	await writeFile(video + ".icap.srt", edited);
	await expect(transcribeVideo(video, tools, undefined, undefined, { comparison: true })).rejects.toThrow("CUDA unavailable");
	expect(spawn).toHaveBeenCalledTimes(1);
	expect(await readFile(video + ".icap.srt", "utf8")).toBe(edited);
	await expect(stat(join(root, "ICAP-ASR"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("preserves an existing lesson subtitle without starting either engine", async () => {
	await writeFile(join(root, "因式分解.srt"), edited);
	await transcribeVideo(join(root, "因式分解.mp4"), tools);
	expect(await readFile(join(root, "因式分解.srt"), "utf8")).toBe(edited);
	expect(spawn).not.toHaveBeenCalled();
	expect(transcribeParaformer).not.toHaveBeenCalled();
});

it("keeps a sidecar another writer supplies during GPU transcription", async () => {
	mockTools(async () => {
		await writeFile(sidecar, edited);
	});
	await transcribeVideo(video, tools);
	expect(await readFile(sidecar, "utf8")).toBe(edited);
	expect((await readdir(root)).filter((item) => item.startsWith(".icap-"))).toEqual([]);
});

it.each(["", "manually edited without timestamps"])("recovers a sidecar containing %j without overwriting it or rerunning transcription", async (invalid) => {
	await writeFile(sidecar, invalid);
	mockTools();
	const onTranscribe = vi.fn();
	const recovery = video + ".icap.srt";
	await expect(transcribeVideo(video, tools, undefined, onTranscribe)).resolves.toBe(recovery);
	await expect(transcribeVideo(video, tools, undefined, onTranscribe)).resolves.toBe(recovery);
	expect(await readFile(sidecar, "utf8")).toBe(invalid);
	expect(await readFile(recovery, "utf8")).toBe(sample);
	expect(onTranscribe).toHaveBeenCalledTimes(1);
});

it("recovers when an unusable sidecar is created during transcription", async () => {
	mockTools(async () => {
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
	mockTools(async () => {
		controller.abort();
	});
	await expect(transcribeVideo(video, tools, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
	await expect(stat(sidecar)).rejects.toMatchObject({ code: "ENOENT" });
	mockTools();
	vi.mocked(transcribeParaformer).mockResolvedValue("");
	await expect(transcribeVideo(video, tools)).rejects.toThrow("No speech");
	await expect(stat(sidecar)).rejects.toMatchObject({ code: "ENOENT" });
});
