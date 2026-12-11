import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { L } from "../../i18n";
import worker from "./paraformer_cuda.py?raw";
import type { GpuAsrEngine } from "./local-transcription";

export const transcribeParaformer: GpuAsrEngine["transcribe"] = async (tools, models, scratch, run, signal) => {
	signal?.throwIfAborted();
	const python = join(tools, "venv", "Scripts", "python.exe");
	try {
		await access(python);
	} catch {
		throw new Error(L(`Set up the CUDA FunASR environment at ${python}.`, `请先安装 CUDA 版 FunASR 环境：${python}。`));
	}
	await writeFile(join(scratch, "transcribe.py"), worker, "utf8");
	await run(python, ["-I", "-X", "utf8", "transcribe.py", models], scratch, signal);
	signal?.throwIfAborted();
	return readFile(join(scratch, "result.srt"), "utf8");
};
