import { expect, it } from "vite-plus/test";
import { modelList } from "./model-list";

it("shows distinct effective levels and resolves stored preferences against the selected model", () => {
	const { thinking } = modelList(null, [
		{ provider: "p", id: "astra", reasoning: true, thinkingLevelMap: { off: null, minimal: "low", xhigh: "xhigh", max: "max" } },
		{ provider: "p", id: "plain", reasoning: false },
		{ provider: "p", id: "unknown" },
	]);
	expect(thinking?.["p/astra"]).toEqual({ off: "low", minimal: "low", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" });
	expect([...new Set(Object.values(thinking!["p/plain"]!))]).toEqual(["off"]);
	expect(thinking?.["p/unknown"]).toBeUndefined();
});
