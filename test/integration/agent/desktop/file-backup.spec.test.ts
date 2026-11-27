import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { boot, readMain } from "../../mobile/phone";

const bundle = resolve("main.js");

// Drive the shared vault-side write_file handler with the in-memory Obsidian app.
describe.skipIf(!existsSync(bundle))("confirmation when an original cannot be backed up", () => {
	async function setup(confirm: "ask" | "auto-edits" | "skip") {
		const phone = await boot(readMain(bundle), { files: { "Lesson.md": "# Lesson", "Notes.md": "old\nother" }, data: { settings: { confirm } } });
		const rt = phone.plugin.runtime;
		const append = vi.fn(async () => { throw new Error("disk full"); });
		phone.app.vault.adapter.append = append;
		const task = { id: "test-task", notePath: "Lesson.md", title: "Edit the note", artifacts: [], round: [] };
		const write = (path = "Notes.md") => rt.writeFile(task, { rel: path, target: "vault", content: "new\nother" });
		const block = () => [...rt.blocks.values()].find((b) => b.taskId === task.id);
		return { phone, rt, append, write, block };
	}

	it("stops an unattended edit with a visible reason, and still creates a new file", async () => {
		const { phone, write, append } = await setup("skip");
		expect(await write()).toMatchObject({ status: "error" });
		expect(phone.files.get("Notes.md")).toBe("old\nother");
		expect(phone.notices.join(" ")).toMatch(/backup/i);
		expect(await write("New.md")).toMatchObject({ status: "written" });
		expect(append).toHaveBeenCalledTimes(1);
	});

	it.each([false, true])("waits for an explicit choice in auto-edits mode (apply = %s)", async (apply) => {
		const { phone, rt, write, block } = await setup("auto-edits");
		const result = write();
		await expect.poll(() => block()?.current?.confirmLabel).toBe("Apply without backup");
		expect(phone.files.get("Notes.md")).toBe("old\nother");
		phone.files.set("Notes.md", "old\nmy example");
		await rt.answer(block(), block().current, { confirmed: apply });
		expect(await result).toMatchObject({ status: apply ? "written" : "declined" });
		expect(phone.files.get("Notes.md")).toBe(apply ? "new\nmy example" : "old\nmy example");
	});

	it("requires a second, informed decision for a pending review reopened after a restart", async () => {
		const { phone, rt, write, block } = await setup("ask");
		const result = write();
		await expect.poll(() => block()?.current?.kind).toBe("review");
		const reopened = await boot(readMain(bundle), { files: Object.fromEntries(phone.files), data: { ...rt.snapshot(), settings: { confirm: "ask" } } });
		await rt.answer(block(), block().current, { confirmed: false });
		expect(await result).toMatchObject({ status: "declined" });
		const resumed = reopened.plugin.runtime;
		const pending = resumed.blocks.get(block().id);
		reopened.app.vault.adapter.append = async () => { throw new Error("disk full"); };
		await resumed.answer(pending, pending.current, { confirmed: true });
		expect(pending.current.confirmLabel).toBe("Apply without backup");
		expect(pending.current.answer).toBeUndefined();
		expect(reopened.files.get("Notes.md")).toBe("old\nother");
		await resumed.answer(pending, pending.current, { confirmed: true });
		expect(reopened.files.get("Notes.md")).toBe("new\nother");
	});

	it("stops on a read error without treating an existing file as new", async () => {
		const { phone, write, append } = await setup("skip");
		phone.app.vault.adapter.read = async () => { throw new Error("read failed"); };
		expect(await write()).toMatchObject({ status: "error" });
		expect(phone.files.get("Notes.md")).toBe("old\nother");
		expect(append).not.toHaveBeenCalled();
	});

	it("applies only the approved lines of an unindexed file after a restart", async () => {
		const { phone, rt } = await setup("ask");
		const path = ".obsidian/example.txt";
		phone.files.set(path, "other change\nold\nlast");
		phone.app.vault.getAbstractFileByPath = () => null;
		phone.app.vault.adapter.process = async (p: string, change: (s: string) => string) => phone.files.set(p, change(phone.files.get(p)!));
		const review = { path, at: 0, find: "old", replace: "new", summary: "" };
		expect(await rt.applyReview(review)).toBe(true);
		expect(phone.files.get(path)).toBe("other change\nnew\nlast");
		expect(await rt.applyReview(review)).toBe(false);
	});
});
