import { clampThinkingLevel, getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type { Api, Model, ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ModelList } from "./backend";
import { THINKING_LEVELS } from "../dsl/commands";

/** Pi's models arrive over JSON in RPC mode. Older responses may carry only the model reference. */
export function modelList(current: string | null, models: readonly unknown[]): ModelList {
	const available: string[] = [];
	const thinking: NonNullable<ModelList["thinking"]> = {};
	for (const value of models) {
		const m = value as Model<Api> | null;
		if (!m || typeof m.provider !== "string" || typeof m.id !== "string") continue;
		const ref = `${m.provider}/${m.id}`;
		available.push(ref);
		if (typeof m.reasoning !== "boolean") continue;
		const supported = getSupportedThinkingLevels(m);
		const effective = (level: string) => {
			const selected = clampThinkingLevel(m, level as ModelThinkingLevel);
			const effort = m.thinkingLevelMap?.[selected];
			// A provider may map two Pi levels to the same effort, e.g. minimal and low.
			return supported.find((l) => l === effort && (m.thinkingLevelMap?.[l] ?? l) === effort) ?? selected;
		};
		thinking[ref] = Object.fromEntries(THINKING_LEVELS.map((level) => [level, effective(level)]));
	}
	return { current, available, thinking };
}
