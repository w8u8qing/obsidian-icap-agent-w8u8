import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { transcribeParaformer } from "./paraformer";

let scratch: string;
let tools: string;
beforeEach(async () => {
	scratch = await mkdtemp(join(tmpdir(), "字幕课 #"));
	tools = join(scratch, "识别工具");
	await mkdir(tools);
	for (const name of ["silero_vad.onnx", "tokens.txt", "model.int8.onnx"]) await writeFile(join(tools, name), name);
	// An odd-size JUNK chunk precedes the PCM data, as RIFF permits.
	const audio = Buffer.alloc(30 + 32000 * 4);
	audio.write("RIFF", 0);
	audio.write("WAVE", 8);
	audio.write("JUNK", 12);
	audio.writeUInt32LE(1, 16);
	audio.write("data", 22);
	audio.writeUInt32LE(32000 * 4, 26);
	await writeFile(join(scratch, "audio.wav"), audio);
});
afterEach(async () => { await rm(scratch, { recursive: true, force: true }); });

it("uses real speech timings, clamps the padding and keeps model arguments ASCII", async () => {
	const controller = new AbortController();
	const run = vi.fn(async () => "Started\r\n0.166 -- 1.232: 乘法公式\r\n1.470 -- 3.280: 因式分解: x 和 y\r\n3.300 -- 3.720: 静音");
	await expect(transcribeParaformer(tools, scratch, run, controller.signal)).resolves.toBe(
		"1\n00:00:00,166 --> 00:00:01,232\n乘法公式\n\n2\n00:00:01,470 --> 00:00:03,000\n因式分解: x 和 y\n",
	);
	expect(await readFile(join(scratch, "model.int8.onnx"), "utf8")).toBe("model.int8.onnx");
	expect(run).toHaveBeenCalledWith(join(tools, "sherpa-onnx-vad-with-offline-asr.exe"), expect.arrayContaining(["--tokens=tokens.txt", "audio.wav"]), scratch, controller.signal, true);
});

it("rejects empty recognizer output and honors cancellation before starting", async () => {
	const run = vi.fn(async () => "Started\n0.123 -- 0.123: 空\n");
	await expect(transcribeParaformer(tools, scratch, run, AbortSignal.abort())).rejects.toThrow();
	expect(run).not.toHaveBeenCalled();
	await expect(transcribeParaformer(tools, scratch, run)).rejects.toThrow();
});
