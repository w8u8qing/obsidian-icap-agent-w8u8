import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { transcribeParaformer } from "./paraformer";

let root: string, python: string, models: string;
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "字幕课 #"));
	python = join(root, "venv", "Scripts", "python.exe");
	models = join(root, "中文 模型");
	await mkdir(join(root, "venv", "Scripts"), { recursive: true });
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("bundles the worker and passes the model directory as one Unicode argument", async () => {
	await writeFile(python, "");
	const srt = "1\n00:00:00,005 --> 00:00:04,000\n随机变量\n";
	const run = vi.fn(() => writeFile(join(root, "result.srt"), srt));
	await expect(transcribeParaformer(root, models, root, run)).resolves.toBe(srt);
	expect(run).toHaveBeenCalledExactlyOnceWith(python, ["-I", "-X", "utf8", "transcribe.py", models], root, undefined);
	expect(await readFile(join(root, "transcribe.py"), "utf8")).toContain("require_gpu");
});

it("reports a missing environment and honors abort before spawning", async () => {
	const run = vi.fn();
	await expect(transcribeParaformer(root, models, root, run)).rejects.toThrow("CUDA FunASR");
	await expect(transcribeParaformer(root, models, root, run, AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
	expect(run).not.toHaveBeenCalled();
});
