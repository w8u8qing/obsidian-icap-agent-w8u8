import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, lstat, mkdtemp, open, readFile, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, extname, isAbsolute, join } from "node:path";
import { L } from "../../i18n";
import { subtitleExcerpt } from "../../video/subtitles";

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

function run(executable: string, args: string[], cwd: string, signal?: AbortSignal): Promise<void> {
	signal?.throwIfAborted();
	return new Promise((resolve, reject) => {
		const child = spawn(executable, args, { cwd, windowsHide: true, shell: false, signal, stdio: ["ignore", "ignore", "pipe"] });
		let diagnostic = "";
		let failure: Error | undefined;
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-1500); });
		child.on("error", (e) => { failure = e; });
		// An abort emits "error" before the process releases its WAV on Windows.
		child.once("close", (code) => {
			if (failure) reject(failure);
			else if (code !== 0) reject(new Error(`${basename(executable)} (${code}): ${diagnostic.trim()}`));
			else resolve();
		});
	});
}

/** Publish a completed sidecar; a subtitle supplied by the learner always wins the race. */
async function publish(sidecar: string, srt: string, signal?: AbortSignal) {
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
			if (code === "EEXIST" && await isFile(sidecar)) return;
			// FAT volumes and some network shares do not implement hard links.
			if (code !== "ENOTSUP" && code !== "ENOSYS" && code !== "EPERM") throw error;
			await copyFile(staging, sidecar, constants.COPYFILE_EXCL).catch(async (e: NodeJS.ErrnoException) => {
				if (e.code !== "EEXIST" || !(await isFile(sidecar))) throw e;
			});
		}
	} finally {
		await rm(staging, { force: true });
	}
}

export async function transcribeVideo(videoPath: string, toolsDirectory: string, signal?: AbortSignal): Promise<void> {
	signal?.throwIfAborted();
	if (!isAbsolute(videoPath) || !isAbsolute(toolsDirectory)) throw new Error(L("Expected an absolute local path.", "视频和工具必须使用本机绝对路径。"));
	const sidecar = join(dirname(videoPath), basename(videoPath, extname(videoPath)) + ".srt");
	const existing = await lstat(sidecar).catch((e: NodeJS.ErrnoException) => {
		if (e.code !== "ENOENT") throw e;
		return null;
	});
	if (existing) {
		if (await isFile(sidecar)) return;
		throw new Error(L(`Cannot write subtitle file: ${sidecar}`, `无法写入字幕文件：${sidecar}`));
	}
	const cli = join(toolsDirectory, process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli");
	const model = join(toolsDirectory, "ggml-small-q5_1.bin");
	if (!(await isFile(cli)) || !(await isFile(model))) {
		throw new Error(L(`Put whisper-cli and ggml-small-q5_1.bin in ${toolsDirectory}.`, `请将 whisper-cli 和模型 ggml-small-q5_1.bin 放在 ${toolsDirectory}。`));
	}
	const ffmpeg = await ffmpegPath(toolsDirectory);
	const scratch = await mkdtemp(join(tmpdir(), "icap-whisper-"));
	try {
		await run(ffmpeg, ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", videoPath, "-map", "0:a:0", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", "audio.wav"], scratch, signal);
		await run(cli, ["-m", model, "-f", "audio.wav", "-l", "auto", "-osrt", "-of", "result"], scratch, signal);
		const srt = await readFile(join(scratch, "result.srt"), "utf8");
		if (!subtitleExcerpt(srt, 0, Infinity)) throw new Error(L("No speech subtitles were recognized.", "没有识别出可用的语音字幕。"));
		await publish(sidecar, srt, signal);
	} finally {
		await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
	}
}
