import type { App } from "obsidian";
import { expect, it, vi } from "vite-plus/test";
import { imageDeliveryNote, readRequestImages } from "./request-images";

vi.mock("obsidian", () => ({ arrayBufferToBase64: (data: ArrayBuffer) => Buffer.from(data).toString("base64") }));

it("identifies the attachments skipped in this request and keeps those reasons when a text-only model receives it", async () => {
	const readBinary = vi.fn(async (file: { name: string }) => {
		if (file.name === "unreadable.png") throw new Error("Read failed");
		return new Uint8Array([1]).buffer;
	});
	const app = {
		metadataCache: { getFirstLinkpathDest: (name: string) => name === "missing.png" ? null : { name, stat: { size: name === "large.png" ? 5 * 1024 * 1024 + 1 : 1 } } },
		vault: { readBinary },
	} as unknown as App;
	const names = ["missing.png", "large.png", "unreadable.png", ...Array.from({ length: 9 }, (_, i) => `frame-${i}.png`)];
	const { images, skipped } = await readRequestImages(app, names.map((name) => `![[${name}]]`).join(" "), "Lecture.md");
	expect(images).toHaveLength(8);
	expect(readBinary).toHaveBeenCalledTimes(9);
	expect(skipped).toEqual(["missing.png (file not found)", "large.png (over 5 MB)", "unreadable.png (could not read file)", "frame-8.png (8-image limit)"]);
	const note = imageDeliveryNote(skipped, images.length);
	for (const reason of skipped) expect(note).toContain(reason);
	expect(note).toContain("only the links for 8 images");
	expect(imageDeliveryNote([], 0)).toBeUndefined();
});
