import { Notice, type Plugin, type TFile, type Vault } from "obsidian";
import { L } from "../i18n";
import "./capture.css";

export interface VideoClip {
	file: TFile;
	seconds: number;
	duration: number;
	frame: Blob;
	document: Document;
}

/** Match Obsidian's actual vault resource URL. Identical filenames in different folders and remote embeds stay distinct. */
export function vaultVideo(vault: Pick<Vault, "getFiles" | "getResourcePath">, src: string): TFile | undefined {
	if (!URL.canParse(src)) return;
	const url = new URL(src);
	if (url.protocol !== "app:") return;
	const resource = (path: string) => path.split(/[?#]/, 1)[0];
	let name: string;
	try {
		name = decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf("/") + 1));
	} catch {
		return;
	}
	return vault.getFiles().find((file) => file.name === name && resource(new URL(vault.getResourcePath(file)).href) === resource(url.href));
}

/** Draw synchronously so that the image and time are from the same click even if playback continues. */
function freezeFrame(video: HTMLVideoElement): Promise<Blob | null> {
	if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return Promise.resolve(null);
	const canvas = video.ownerDocument.createElement("canvas");
	const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
	canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
	canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
	return new Promise((resolve) => {
		try {
			const ctx = canvas.getContext("2d");
			if (!ctx) return resolve(null);
			ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
			canvas.toBlob(resolve, "image/jpeg", 0.9);
		} catch {
			resolve(null);
		}
	});
}

/** Native Obsidian players may taint a canvas. Seek a CORS-enabled decoder on the same local file. */
async function decodeFrame(doc: Document, src: string, seconds: number, signal: AbortSignal): Promise<Blob | null> {
	const video = doc.createElement("video");
	video.crossOrigin = "anonymous";
	video.preload = "auto";
	video.muted = true;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let cancel: (() => void) | undefined;
	try {
		return await new Promise<Blob | null>((resolve) => {
			cancel = () => resolve(null);
			signal.addEventListener("abort", cancel, { once: true });
			if (signal.aborted) return cancel();
			timer = setTimeout(cancel, 10_000);
			video.onerror = cancel;
			let drawing = false;
			const check = () => {
				if (drawing || video.seeking || video.readyState < 2 || Math.abs(video.currentTime - seconds) >= 0.001) return;
				drawing = true;
				void freezeFrame(video).then(resolve, cancel);
			};
			video.onloadedmetadata = () => {
				if (video.currentTime !== seconds) video.currentTime = seconds;
				check();
			};
			video.onloadeddata = video.onseeked = video.oncanplay = check;
			// A player's #t= fragment may describe an earlier starting point.
			video.src = src.split("#", 1)[0];
		});
	} finally {
		clearTimeout(timer);
		if (cancel) signal.removeEventListener("abort", cancel);
		video.onloadedmetadata = video.onloadeddata = video.onseeked = video.oncanplay = video.onerror = null;
		video.removeAttribute("src");
		video.load();
	}
}

export function installVideoClipButtons(plugin: Plugin, onClip: (clip: VideoClip) => void) {
	const { vault, workspace } = plugin.app;
	const windows = new Map<Document, () => void>();
	let disposed = false;
	function watch(doc: Document) {
		if (disposed || windows.has(doc)) return;
		const buttons = new WeakMap<HTMLVideoElement, HTMLButtonElement>();
		const controller = new AbortController();
		function update(video: HTMLVideoElement) {
			const old = buttons.get(video);
			if (!video.isConnected || video.ownerDocument !== doc || !video.closest(".workspace-leaf-content") || !vaultVideo(vault, video.currentSrc || video.src)) {
				old?.remove();
				buttons.delete(video);
				return;
			}
			if (old && video.nextElementSibling === old) return;
			const button = old ?? doc.createElement("button");
			if (!old) {
				button.type = "button";
				button.contentEditable = "false";
				button.className = "icap-clip-ask";
				button.textContent = L("Ask about this clip", "问当前片段");
				button.onpointerdown = button.onmousedown = (e) => e.stopPropagation();
				button.onclick = async (event) => {
					event.stopPropagation();
					const src = video.currentSrc || video.src;
					const file = vaultVideo(vault, src);
					if (!file || !video.isConnected || !Number.isFinite(video.currentTime) || video.readyState < 2 || video.seeking) {
						new Notice(L("Wait for the current frame to load, then try again.", "请等当前画面加载或跳转完成，再点「问当前片段」。"));
						return;
					}
					const seconds = video.currentTime;
					const duration = Number.isFinite(video.duration) ? video.duration : Infinity;
					button.disabled = true;
					try {
						const native = await freezeFrame(video);
						const frame = native?.size ? native : await decodeFrame(doc, src, seconds, controller.signal);
						if (disposed || !windows.has(doc)) return;
						if (!frame?.size) {
							new Notice(L("Could not capture this frame. Play or seek the video and try again.", "未能截取这一帧。请播放视频或移动进度条后再试。"));
							return;
						}
						onClip({ file, seconds, duration, frame, document: doc });
					} finally {
						button.disabled = false;
					}
				};
				buttons.set(video, button);
			}
			video.after(button);
		}
		const onMediaChange = (e: Event) => {
			const el = e.target as HTMLElement | null;
			if (el?.localName === "video") update(el as HTMLVideoElement);
		};
		doc.addEventListener("loadedmetadata", onMediaChange, true);
		doc.addEventListener("emptied", onMediaChange, true);
		const observer = new MutationObserver((changes) => {
			for (const change of changes) {
				for (const node of [...change.addedNodes, ...change.removedNodes]) {
					if (node.nodeType !== 1) continue;
					const el = node as Element;
					if (el.localName === "video") update(el as HTMLVideoElement);
					else el.querySelectorAll("video").forEach(update);
				}
			}
		});
		observer.observe(doc, { childList: true, subtree: true });
		doc.querySelectorAll("video").forEach(update);
		windows.set(doc, () => {
			controller.abort();
			observer.disconnect();
			doc.removeEventListener("loadedmetadata", onMediaChange, true);
			doc.removeEventListener("emptied", onMediaChange, true);
			doc.querySelectorAll(".icap-clip-ask").forEach((button) => button.remove());
		});
	}
	workspace.onLayoutReady(() => {
		watch(document);
		workspace.iterateAllLeaves((leaf) => watch(leaf.view.containerEl.ownerDocument));
	});
	plugin.registerEvent(workspace.on("window-open", (_, win) => watch(win.document)));
	plugin.registerEvent(workspace.on("window-close", (_, win) => {
		windows.get(win.document)?.();
		windows.delete(win.document);
	}));
	plugin.register(() => {
		disposed = true;
		for (const cleanup of windows.values()) cleanup();
		windows.clear();
	});
}
