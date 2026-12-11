/** Stable engine IDs are persisted in settings. The desktop registry implements each entry. */
export const asrEngines = { paraformer: "FunASR · Paraformer (CUDA)" } as const;
export type AsrEngine = keyof typeof asrEngines;
export type EngineChoice = "auto" | AsrEngine;

export function isEngineChoice(value: string): value is EngineChoice {
	return value === "auto" || Object.hasOwn(asrEngines, value);
}
