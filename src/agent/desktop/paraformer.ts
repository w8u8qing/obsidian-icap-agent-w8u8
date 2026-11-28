import { copyFile, link, open } from "node:fs/promises";
import { join, relative } from "node:path";
import { L } from "../../i18n";

/** Read only the RIFF chunk headers of the locally converted 16 kHz, mono, 16-bit PCM file. */
async function lessonDurationMs(wav: string): Promise<number> {
	const file = await open(wav, "r");
	try {
		const { size } = await file.stat();
		const header = Buffer.alloc(8);
		for (let offset = 12; offset + 8 <= size;) {
			const { bytesRead } = await file.read(header, 0, 8, offset);
			if (bytesRead !== 8) break;
			const length = header.readUInt32LE(4);
			if (header.toString("ascii", 0, 4) === "data") {
				const bytes = Math.min(length, size - offset - 8);
				// FFmpeg appends one second of silence so Silero flushes an active final utterance.
				return Math.max(0, Math.round(bytes / 32) - 1000);
			}
			offset += 8 + length + (length % 2);
		}
		throw new Error(L("Cannot read the lesson audio duration.", "无法读取课程音频的时长。"));
	} finally {
		await file.close();
	}
}

function srtTimestamp(ms: number): string {
	const padded = (n: number) => String(n).padStart(2, "0");
	const seconds = Math.floor(ms / 1000);
	return `${padded(Math.floor(seconds / 3600))}:${padded(Math.floor(seconds / 60) % 60)}:${padded(seconds % 60)},${String(ms % 1000).padStart(3, "0")}`;
}

export async function transcribeParaformer(
	toolsDirectory: string,
	scratch: string,
	run: (exe: string, args: string[], cwd: string, signal?: AbortSignal, captureStdout?: boolean) => Promise<string>,
	signal?: AbortSignal,
): Promise<string> {
	signal?.throwIfAborted();
	const duration = await lessonDurationMs(join(scratch, "audio.wav"));
	// sherpa's Windows executable reads argv in the system code page. Only alias non-ASCII model paths.
	let models = relative(scratch, toolsDirectory);
	if (/[^\x20-\x7e]/u.test(models)) {
		for (const name of ["silero_vad.onnx", "tokens.txt", "model.int8.onnx"]) {
			signal?.throwIfAborted();
			const from = join(toolsDirectory, name);
			const to = join(scratch, name);
			await link(from, to).catch(async (error: NodeJS.ErrnoException) => {
				if (!["EXDEV", "ENOTSUP", "ENOSYS", "EPERM", "EACCES"].includes(error.code ?? "")) throw error;
				await copyFile(from, to);
			});
		}
		models = ".";
	}
	const lines = await run(join(toolsDirectory, "sherpa-onnx-vad-with-offline-asr.exe"), [
		"--provider=cpu", "--num-threads=4", "--model-type=paraformer",
		`--silero-vad-model=${join(models, "silero_vad.onnx")}`, `--tokens=${join(models, "tokens.txt")}`, `--paraformer=${join(models, "model.int8.onnx")}`,
		"--silero-vad-max-speech-duration=20", "--silero-vad-min-silence-duration=0.5", "audio.wav",
	], scratch, signal, true);
	signal?.throwIfAborted();
	const cues: string[] = [];
	for (const line of lines.split(/\r?\n/)) {
		const match = /^(\d+\.\d{3}) -- (\d+\.\d{3}):\s*(.+?)\s*$/u.exec(line);
		if (!match || !match[3].trim()) continue;
		const start = Math.round(Number(match[1]) * 1000);
		const end = Math.min(duration, Math.round(Number(match[2]) * 1000));
		if (end <= start) continue;
		cues.push(`${cues.length + 1}\n${srtTimestamp(start)} --> ${srtTimestamp(end)}\n${match[3]}`);
	}
	if (!cues.length) throw new Error(L("No speech subtitles were recognized.", "没有识别出可用的语音字幕。"));
	return cues.join("\n\n") + "\n";
}
