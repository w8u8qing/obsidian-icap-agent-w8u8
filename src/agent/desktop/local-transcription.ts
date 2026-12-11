import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, lstat, mkdir, mkdtemp, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, extname, isAbsolute, join } from "node:path";
import { L } from "../../i18n";
import { hasSubtitleCues, recoverySubtitlePath } from "../../video/subtitles";
import { isEngineChoice, type AsrEngine, type EngineChoice } from "../../video/asr-engines";
import { transcribeParaformer } from "./paraformer";

export function getAsrDirectory(): string {
	return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "ICAP", "asr");
}

function isFile(path: string): Promise<boolean> {
	return stat(path).then((s) => s.isFile(), () => false);
}

async function ffmpegPath(toolsDirectory: string): Promise<string> {
	const name = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
	for (const directory of [toolsDirectory, join(dirname(toolsDirectory), "whisper"), ...(process.env.PATH ?? "").split(delimiter)]) {
		if (!isAbsolute(directory)) continue;
		const file = join(directory, name);
		if (await isFile(file)) return file;
	}
	throw new Error(L("FFmpeg was not found. Install FFmpeg and restart Obsidian.", "找不到 FFmpeg。请安装 FFmpeg 后重启 Obsidian。"));
}

function run(executable: string, args: string[], cwd: string, signal?: AbortSignal): Promise<void> {
	signal?.throwIfAborted();
	return new Promise((resolve, reject) => {
		const child = spawn(executable, args, { cwd, windowsHide: true, shell: false, signal, stdio: ["ignore", "ignore", "pipe"] });
		let diagnostic = "";
		let failure: Error | undefined;
		child.stderr?.setEncoding("utf8");
		child.stderr?.on("data", (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-1500); });
		child.on("error", (e) => { failure = e; });
		// An abort emits "error" before the process releases its WAV on Windows.
		child.once("close", (code) => {
			if (failure) reject(failure);
			else if (code !== 0) reject(new Error(`${basename(executable)} (${code}): ${diagnostic.trim()}`));
			else resolve();
		});
	});
}

export interface GpuAsrEngine {
	transcribe: (tools: string, models: string, scratch: string, runProcess: typeof run, signal?: AbortSignal) => Promise<string>;
}

// Auto uses the curated default. Manual choices never fall back to another adapter.
const engines: Record<AsrEngine, GpuAsrEngine> = { paraformer: { transcribe: transcribeParaformer } };

export interface TranscriptionOptions {
	engine?: EngineChoice;
	modelDirectory?: string;
	comparison?: boolean;
}

async function subtitleState(path: string): Promise<"missing" | "valid" | "invalid"> {
	const existing = await lstat(path).catch((e: NodeJS.ErrnoException) => {
		if (e.code !== "ENOENT") throw e;
		return null;
	});
	if (!existing) return "missing";
	if (!existing.isFile() && !(existing.isSymbolicLink() && await isFile(path))) {
		throw new Error(L(`Cannot read subtitle file: ${path}`, `无法读取字幕文件：${path}`));
	}
	return hasSubtitleCues(await readFile(path, "utf8")) ? "valid" : "invalid";
}

/** Exclusive publication preserves a concurrent writer; validate the winning file before reporting success. */
async function publish(sidecar: string, srt: string, signal?: AbortSignal): Promise<boolean> {
	const staging = join(dirname(sidecar), `.icap-${randomUUID()}.tmp`);
	const stage = await open(staging, "wx");
	try {
		try { await stage.writeFile(srt, "utf8"); }
		finally { await stage.close(); }
		signal?.throwIfAborted();
		try {
			await link(staging, sidecar);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code === "EEXIST") return await subtitleState(sidecar) === "valid";
			// FAT volumes and some network shares do not implement hard links.
			if (code !== "ENOTSUP" && code !== "ENOSYS" && code !== "EPERM") throw error;
			try {
				await copyFile(staging, sidecar, constants.COPYFILE_EXCL);
			} catch (e) {
				if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
				return await subtitleState(sidecar) === "valid";
			}
		}
		return true;
	} finally {
		await rm(staging, { force: true });
	}
}

export async function transcribeVideo(videoPath: string, toolsDirectory: string, signal?: AbortSignal, onTranscribe?: () => void, options: TranscriptionOptions = {}): Promise<string> {
	signal?.throwIfAborted();
	if (!isAbsolute(videoPath) || !isAbsolute(toolsDirectory)) throw new Error(L("Expected an absolute local path.", "视频和工具必须使用本机绝对路径。"));
	const sidecar = join(dirname(videoPath), basename(videoPath, extname(videoPath)) + ".srt");
	const recovery = recoverySubtitlePath(videoPath);
	const original = options.comparison ? "missing" : await subtitleState(sidecar);
	if (original === "valid") return sidecar;
	const recovered = options.comparison ? "missing" : await subtitleState(recovery);
	if (recovered === "valid") return recovery;
	const recoveryConflict = () => new Error(L(`Rename or move the unusable subtitle file and try again: ${recovery}`, `请重命名或移走这份无有效字幕的文件后重试：${recovery}`));
	if (original === "invalid" && recovered === "invalid") throw recoveryConflict();

	const choice = options.engine ?? "auto";
	if (!isEngineChoice(choice)) throw new Error(L(`Unknown subtitle engine: ${choice}`, `未知字幕引擎：${choice}`));
	const id = choice === "auto" ? "paraformer" : choice;
	const models = options.modelDirectory?.trim() || join(toolsDirectory, "models", id);
	if (!isAbsolute(models)) throw new Error(L("Choose an absolute model folder.", "请填写模型包的绝对路径。"));
	onTranscribe?.();
	const ffmpeg = await ffmpegPath(toolsDirectory);
	const scratch = await mkdtemp(join(tmpdir(), "icap-asr-"));
	try {
		await run(ffmpeg, ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", videoPath, "-map", "0:a:0", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", "audio.wav"], scratch, signal);
		const srt = await engines[id].transcribe(toolsDirectory, models, scratch, run, signal);
		signal?.throwIfAborted();
		if (!hasSubtitleCues(srt)) throw new Error(L("No speech subtitles were recognized.", "没有识别出可用的语音字幕。"));
		if (options.comparison) {
			const parent = join(dirname(videoPath), "ICAP-ASR", basename(videoPath));
			await mkdir(parent, { recursive: true });
			const stamp = new Date().toISOString().replace(/[:.]/g, "-");
			const runDir = await mkdtemp(join(parent, `${stamp}-${id}-`));
			try {
				const result = join(runDir, (basename(models) || id) + ".srt");
				await writeFile(result, srt, { encoding: "utf8", flag: "wx", signal });
				return result;
			} catch (error) {
				await rm(runDir, { recursive: true, force: true });
				throw error;
			}
		}
		if (original === "missing" && await publish(sidecar, srt, signal)) return sidecar;
		if (await publish(recovery, srt, signal)) return recovery;
		throw recoveryConflict();
	} finally {
		await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
	}
}
