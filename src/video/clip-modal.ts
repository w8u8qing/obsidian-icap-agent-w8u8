import { MarkdownView, Modal, Notice, Platform, Setting, type TFile } from "obsidian";
import type IcapPlugin from "../main";
import { L } from "../i18n";
import type { VideoClip } from "./capture";
import { clipTimestamp, readClipSubtitles, type ClipSubtitles } from "./subtitles";
import "./clip-modal.css";

function excerptOf(subs: ClipSubtitles): string {
	switch (subs.status) {
		case "ok": return subs.text;
		case "empty": return L("No subtitle cues in this time range.", "这个时间段没有可用的字幕。");
		case "invalid": return L(`No readable timed cues in ${subs.path}.`, `字幕文件中没有可读的时间轴和文本：${subs.path}`);
		case "missing": return L(`No matching subtitle file: ${subs.path}`, `未找到同名字幕：${subs.path}`);
		case "error": return L(`Could not read subtitles: ${subs.path}`, `字幕读取失败：${subs.path}`);
	}
}

export class ClipQuestionModal extends Modal {
	private previewUrl = "";
	private frame: TFile | null = null;
	private sending = false;

	constructor(private plugin: IcapPlugin, private clip: VideoClip) {
		super(plugin.app);
	}

	async onOpen() {
		const { file, seconds, duration, frame } = this.clip;
		const el = this.contentEl;
		this.setTitle(L("Ask about this clip", "问当前片段"));
		const time = clipTimestamp(seconds);
		el.createDiv({ cls: "icap-clip-caption", text: `${file.path} · ${time}` });
		this.previewUrl = URL.createObjectURL(frame);
		el.createEl("img", { cls: "icap-clip-preview", attr: { src: this.previewUrl, alt: L(`Video frame at ${time}`, `${time} 的视频画面`) } });
		const details = el.createEl("details", { cls: "icap-clip-source" });
		const summary = details.createEl("summary", { text: L("Reading subtitles…", "正在读取字幕…") });
		const question = el.createEl("textarea", { cls: "icap-video-question", attr: { "aria-label": L("Question", "问题"), placeholder: L("What would you like to ask about this frame?", "看着这张画面，你想问什么？"), rows: "3" } });
		const targetPath = file.path.slice(0, -file.extension.length - 1) + L("-questions.md", "-助教.md");
		const workspace = this.app.workspace;
		const leaves = workspace.getLeavesOfType("markdown").filter((leaf) => leaf.view.containerEl.ownerDocument === this.clip.document);
		const notes = leaves.map((leaf) => leaf.view instanceof MarkdownView ? leaf.view.file?.path : undefined).filter((path): path is string => !!path);
		const active = workspace.getActiveFile();
		let target = active && notes.includes(active.path) ? active.path : notes[0] ?? targetPath;
		new Setting(el).setName(L("Save question to", "写入笔记")).addDropdown((d) => {
			for (const path of new Set([...notes, targetPath])) d.addOption(path, path);
			d.setValue(target).onChange((path) => { target = path; });
		});
		const send = el.createEl("button", { cls: "mod-cta", text: L("Send to ICAP", "发送给 ICAP") });
		send.disabled = true;
		question.focus();
		let subs = await readClipSubtitles(this.app, file, seconds, duration);
		if (!this.previewUrl) return;
		const range = `${clipTimestamp(subs.start)}–${clipTimestamp(subs.end)}`;
		const source = `${file.path} · ${time} (${range})`;
		const renderSubtitles = () => {
			summary.textContent = subs.status === "ok" ? L(`View cited subtitles · ${range}`, `查看引用字幕 · ${range}`) : excerptOf(subs);
			if (subs.status === "ok") details.createDiv({ cls: "icap-clip-excerpt", text: subs.text });
		};
		renderSubtitles();
		if (Platform.isWin && !Platform.isMobile && (subs.status === "missing" || subs.status === "invalid")) {
			const action = subs.status === "invalid"
				? L("Generate subtitles in a separate file", "保留原文件，重新生成字幕")
				: L("Generate subtitles", "生成字幕");
			const generate = el.createEl("button", { text: action });
			details.after(generate);
			const observe = async (job: Promise<void>) => {
				generate.disabled = true;
				generate.textContent = L("Transcribing locally… You can close this window.", "正在本机转写… 可关闭窗口继续看课");
				send.textContent = L("Ask with the frame only", "先只问画面");
				try {
					await job;
					if (!this.previewUrl) return;
					subs = await readClipSubtitles(this.app, file, seconds, duration);
					if (!this.previewUrl) return;
					renderSubtitles();
					if (subs.status === "ok" || subs.status === "empty") generate.remove();
				} catch { /* The plugin reports the failure, including when this window has closed. */ }
				finally {
					generate.disabled = false;
					generate.textContent = action;
					send.textContent = L("Send to ICAP", "发送给 ICAP");
				}
			};
			generate.onclick = () => void observe(this.plugin.generateSubtitles(file));
			const job = this.plugin.subtitleJobs.get(file);
			if (job) void observe(job);
		}
		const refresh = () => { send.disabled = this.sending || !question.value.trim(); };
		refresh();
		question.oninput = refresh;
		send.onclick = async () => {
			if (send.disabled || this.sending) return;
			this.sending = true;
			refresh();
			const text = question.value.trim();
			const destination = target;
			try {
				const vault = this.app.vault;
				let note = vault.getFileByPath(destination);
				if (!note && destination === targetPath) {
					try { note = await vault.create(destination, ""); }
					catch (e) { note = vault.getFileByPath(destination); if (!note) throw e; }
				}
				if (!note) throw new Error(L("The selected note is no longer available.", "所选笔记已不存在。"));
				const leaf = leaves.find((l) => l.view instanceof MarkdownView && l.view.file === note);
				if (leaf) await workspace.revealLeaf(leaf);
				else await workspace.getLeaf("split", "vertical").openFile(note);
				if (!this.frame) {
					const name = `ICAP-frame-${time.replaceAll(":", "-")}-${crypto.randomUUID()}.jpg`;
					const path = await this.app.fileManager.getAvailablePathForAttachment(name, note.path);
					this.frame = await vault.createBinary(path, await frame.arrayBuffer());
				}
				await this.plugin.runtime.requestClip(note.path, text, { source, excerpt: excerptOf(subs), framePath: this.frame.path });
				this.close();
			} catch (e) {
				new Notice(L("Could not submit the question: ", "提问未能提交：") + (e instanceof Error ? e.message : String(e)));
			} finally {
				this.sending = false;
				refresh();
			}
		};
	}

	onClose() {
		if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
		this.previewUrl = "";
		this.contentEl.empty();
	}
}
