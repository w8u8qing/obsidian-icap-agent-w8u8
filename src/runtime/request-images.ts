import { arrayBufferToBase64, type App } from "obsidian";
import type { AgentImage } from "../agent/backend";
import { imageEmbeds, imageType } from "../dsl/links";
import { L } from "../i18n";

const MAX_IMAGES = 8;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Read the embedded images once for this delivery attempt. The note keeps only the skipped names and reasons. */
export async function readRequestImages(app: App, text: string, notePath: string) {
	const images: AgentImage[] = [];
	const skipped: string[] = [];
	for (const link of imageEmbeds(text)) {
		const file = app.metadataCache.getFirstLinkpathDest(link, notePath);
		const mimeType = file && imageType(file.name);
		if (!file) skipped.push(`${link} (${L("file not found", "找不到文件")})`);
		else if (!mimeType) skipped.push(`${link} (${L("unsupported format", "格式不支持")})`);
		else if (file.stat.size > MAX_IMAGE_BYTES) skipped.push(`${link} (${L("over 5 MB", "超过 5 MB")})`);
		else if (images.length >= MAX_IMAGES) skipped.push(`${link} (${L(`${MAX_IMAGES}-image limit`, `每次最多 ${MAX_IMAGES} 张`)})`);
		else {
			try {
				images.push({ data: arrayBufferToBase64(await app.vault.readBinary(file)), mimeType });
			} catch {
				skipped.push(`${link} (${L("could not read file", "无法读取文件")})`);
			}
		}
	}
	return { images, skipped };
}

/** The request still contains its original links even if its image data did not reach the agent. */
export function imageDeliveryNote(skipped: string[], missing = 0): string | undefined {
	const notes: string[] = [];
	if (skipped.length) notes.push(L(`Images skipped: ${skipped.join(", ")}.`, `未发送的图片：${skipped.join("、")}。`));
	if (missing > 0) notes.push(L(`This model received only the links for ${missing} ${missing === 1 ? "image" : "images"}. Check that it supports image input.`, `当前模型只收到了其中 ${missing} 张图片的链接。请确认模型支持图片输入。`));
	return notes.join(" ") || undefined;
}
