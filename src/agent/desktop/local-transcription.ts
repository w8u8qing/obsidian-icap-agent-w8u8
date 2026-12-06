import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, lstat, mkdtemp, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, extname, isAbsolute, join } from "node:path";
import { L } from "../../i18n";
import { hasSubtitleCues, recoverySubtitlePath } from "../../video/subtitles";
import { transcribeParaformer } from "./paraformer";

const algebraTopic = /等式变形|因式分解|乘法公式|整式乘法/u;

export function getWhisperDirectory(): string {
	return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "ICAP", "whisper");
}

function isFile(path: string): Promise<boolean> {
	return stat(path).then((s) => s.isFile(), () => false);
}

async function ffmpegPath(toolsDirectory: string): Promise<string> {
	const name = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
	for (const directory of [toolsDirectory, ...(process.env.PATH ?? "").split(delimiter)]) {
		if (!isAbsolute(directory)) continue;
		const file = join(directory, name);
		if (await isFile(file)) return file;
	}
	throw new Error(L("FFmpeg was not found. Install FFmpeg and restart Obsidian.", "找不到 FFmpeg。请安装 FFmpeg 后重启 Obsidian。"));
}

function run(executable: string, args: string[], cwd: string, signal?: AbortSignal, captureStdout = false): Promise<string> {
	signal?.throwIfAborted();
	return new Promise((resolve, reject) => {
		const child = spawn(executable, args, { cwd, windowsHide: true, shell: false, signal, stdio: ["ignore", captureStdout ? "pipe" : "ignore", "pipe"] });
		let output = "";
		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => { output += chunk; });
		let diagnostic = "";
		let failure: Error | undefined;
		child.stderr?.setEncoding("utf8");
		child.stderr?.on("data", (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-1500); });
		child.on("error", (e) => { failure = e; });
		// An abort emits "error" before the process releases its WAV on Windows.
		child.once("close", (code) => {
			if (failure) reject(failure);
			else if (code !== 0) reject(new Error(`${basename(executable)} (${code}): ${diagnostic.trim()}`));
			else resolve(output);
		});
	});
}

async function transcribeWhisper(toolsDirectory: string, scratch: string, signal?: AbortSignal): Promise<string> {
	const cli = join(toolsDirectory, process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli");
	let model = join(toolsDirectory, "ggml-large-v3.bin");
	if (!(await isFile(model))) model = join(toolsDirectory, "ggml-small-q5_1.bin");
	if (!(await isFile(cli)) || !(await isFile(model))) {
		throw new Error(L(`Put whisper-cli and a model (ggml-large-v3.bin or ggml-small-q5_1.bin) in ${toolsDirectory}.`, `请将 whisper-cli 和一个模型（ggml-large-v3.bin 或 ggml-small-q5_1.bin）放在 ${toolsDirectory}。`));
	}
	// whisper-cli reads one UTF-8 argument per line; Windows argv uses the system code page.
	if (/[\r\n]/u.test(model)) throw new Error(L("The model path must fit on one line.", "模型路径不能包含换行符。"));
	await writeFile(join(scratch, "args.txt"), ["-m", model, "-f", "audio.wav", "-l", "auto", "-osrt", "-of", "result"].join("\n"), "utf8");
	await run(cli, ["@args.txt"], scratch, signal);
	return readFile(join(scratch, "result.srt"), "utf8");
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

export async function transcribeVideo(videoPath: string, toolsDirectory: string, signal?: AbortSignal, onTranscribe?: () => void): Promise<string> {
	signal?.throwIfAborted();
	if (!isAbsolute(videoPath) || !isAbsolute(toolsDirectory)) throw new Error(L("Expected an absolute local path.", "视频和工具必须使用本机绝对路径。"));
	const sidecar = join(dirname(videoPath), basename(videoPath, extname(videoPath)) + ".srt");
	const recovery = recoverySubtitlePath(videoPath);
	const original = await subtitleState(sidecar);
	if (original === "valid") return sidecar;
	const recovered = await subtitleState(recovery);
	if (recovered === "valid") return recovery;
	const recoveryConflict = () => new Error(L(`Rename or move the unusable subtitle file and try again: ${recovery}`, `请重命名或移走这份无有效字幕的文件后重试：${recovery}`));
	if (original === "invalid" && recovered === "invalid") throw recoveryConflict();
	onTranscribe?.();
	const ffmpeg = await ffmpegPath(toolsDirectory);
	const algebra = algebraTopic.test(basename(videoPath)) || algebraTopic.test(basename(dirname(videoPath)));
	const paraDirectory = join(dirname(toolsDirectory), "paraformer");
	const paraFiles = ["sherpa-onnx-vad-with-offline-asr.exe", "model.int8.onnx", "tokens.txt", "silero_vad.onnx"];
	const available = algebra ? await Promise.all(paraFiles.map((name) => isFile(join(paraDirectory, name)))) : [];
	const useParaformer = algebra && available.every(Boolean);
	const scratch = await mkdtemp(join(tmpdir(), "icap-whisper-"));
	try {
		// Silence lets Silero finish the final spoken segment even when the recording ends mid-sentence.
		const padding = useParaformer ? ["-af", "apad=pad_dur=1"] : [];
		await run(ffmpeg, ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", videoPath, "-map", "0:a:0", "-ar", "16000", "-ac", "1", ...padding, "-c:a", "pcm_s16le", "audio.wav"], scratch, signal);
		const srt = useParaformer
			? await transcribeParaformer(paraDirectory, scratch, run, signal)
			: await transcribeWhisper(toolsDirectory, scratch, signal);
		if (!hasSubtitleCues(srt)) throw new Error(L("No speech subtitles were recognized.", "没有识别出可用的语音字幕。"));
		if (original === "missing" && await publish(sidecar, srt, signal)) return sidecar;
		if (await publish(recovery, srt, signal)) return recovery;
		throw recoveryConflict();
	} finally {
		await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
	}
}
