import { expect, it, vi } from "vite-plus/test";
import { Window } from "happy-dom";
import type { Plugin, TFile } from "obsidian";
import { installVideoClipButtons, vaultVideo } from "./capture";

vi.mock("obsidian", () => ({ Notice: class {} }));

it("binds a player to the exact vault video, including an escaped name and media fragment", () => {
	const name = "第 1#讲.mp4";
	const files = ["A", "B"].map((directory) => ({ name, path: `${directory}/${name}` }) as TFile);
	const vault = {
		getFiles: () => files,
		getResourcePath: (file: TFile) => "app://local/vault/" + file.path.split("/").map(encodeURIComponent).join("/") + "?updated",
	};
	const url = "app://local/vault/B/" + encodeURIComponent(name) + "?old#t=15";
	expect(vaultVideo(vault, url)).toBe(files[1]);
	expect(vaultVideo(vault, url.replace("/vault/", "/other/"))).toBeUndefined();
	expect(vaultVideo(vault, url.replace("app:", "https:"))).toBeUndefined();
	expect(vaultVideo(vault, "app://local/vault/%")).toBeUndefined();
});

it("only opens a clip with the exact time and a nonempty image of the decoded frame", async () => {
	const win = new Window();
	vi.stubGlobal("document", win.document);
	vi.stubGlobal("MutationObserver", win.MutationObserver);
	const file = { name: "lesson.mp4", path: "lesson.mp4" } as TFile;
	const src = "app://local/vault/lesson.mp4";
	const cleanup: (() => void)[] = [];
	const plugin = {
		app: { vault: { getFiles: () => [file], getResourcePath: () => src }, workspace: {
			on: vi.fn(), onLayoutReady: (cb: () => void) => cb(), iterateAllLeaves: vi.fn(),
		} },
		registerEvent: vi.fn(), register: (cb: () => void) => cleanup.push(cb),
	};
	const leaf = document.createElement("div");
	leaf.className = "workspace-leaf-content";
	const video = leaf.appendChild(document.createElement("video"));
	Object.defineProperties(video, {
		currentSrc: { value: src }, readyState: { value: 4 }, currentTime: { value: 42, writable: true },
		seeking: { value: true, configurable: true }, videoWidth: { value: 640 }, videoHeight: { value: 480 },
	});
	document.body.appendChild(leaf);
	let encoded: BlobCallback | undefined;
	const onClip = vi.fn();
	const drawImage = vi.fn();
	const create = vi.spyOn(document, "createElement");
	vi.spyOn(win.HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as never);
	vi.spyOn(win.HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => { encoded = cb as BlobCallback; });
	try {
		installVideoClipButtons(plugin as unknown as Plugin, onClip);
		const button = leaf.querySelector("button")!;
		button.click();
		expect(drawImage).not.toHaveBeenCalled();
		Object.defineProperty(video, "seeking", { value: false });
		button.click();
		encoded!(null);
		await Promise.resolve();
		const decoder = create.mock.results.at(-1)!.value as HTMLVideoElement;
		expect(decoder.crossOrigin).toBe("anonymous");
		decoder.dispatchEvent(new win.Event("error") as unknown as Event);
		await vi.waitFor(() => expect(button.disabled).toBe(false));
		expect(onClip).not.toHaveBeenCalled();
		button.click();
		expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 640, 480);
		video.currentTime = 75;
		const frame = new Blob(["fixture"], { type: "image/jpeg" });
		encoded!(frame);
		await Promise.resolve();
		expect(onClip).toHaveBeenCalledWith(expect.objectContaining({ file, seconds: 42, frame }));
		// Model a tainted native canvas. The detached decoder seeks the original time, not the current player time.
		button.click();
		video.currentTime = 90;
		encoded!(null);
		await Promise.resolve();
		const clone = create.mock.results.at(-1)!.value as HTMLVideoElement;
		Object.defineProperties(clone, {
			readyState: { value: 4 }, videoWidth: { value: 640 }, videoHeight: { value: 480 },
		});
		clone.dispatchEvent(new win.Event("loadedmetadata") as unknown as Event);
		expect(clone.currentTime).toBe(75);
		await Promise.resolve();
		expect(drawImage).toHaveBeenLastCalledWith(clone, 0, 0, 640, 480);
		encoded!(frame);
		await vi.waitFor(() => expect(button.disabled).toBe(false));
		expect(onClip).toHaveBeenLastCalledWith(expect.objectContaining({ seconds: 75, frame }));
		expect(clone.hasAttribute("src")).toBe(false);
	} finally {
		cleanup.forEach((f) => f());
		leaf.remove();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		await win.happyDOM.close();
	}
});
