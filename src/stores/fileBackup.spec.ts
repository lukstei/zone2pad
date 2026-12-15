import { describe, expect, it } from "vitest";
import { memoryStorage } from "../testing/memoryStorage";
import { parseExport, serializeExport } from "./exportData";
import {
	type BackupFileHandle,
	createFileBackup,
	type FilePickers,
	type HandleStore,
	mergeHistory,
} from "./fileBackup";
import { createHistoryStore } from "./historyStore";
import type { FinishedSession } from "./sessionStore";
import { createSettingsStore } from "./settingsStore";

const calibration = { zoneThresholds: { z1z2: 110, z2z3: 130 }, restingHr: 60 };

function session(startedAt: number): FinishedSession {
	return {
		workout: {
			id: `w-${startedAt}`,
			durationSec: 60,
			startSpeed: 4,
			incline: 0,
			warmupSec: 10,
		},
		calibration,
		startedAt,
		endedAt: startedAt + 60_000,
		samples: [{ t: 10, hr: 115, speed: 4, incline: 0 }],
	};
}

function mockHandle(
	name: string,
	initialText = "",
	initialPerm: PermissionState = "granted",
) {
	let text = initialText;
	let perm: PermissionState = initialPerm;
	let writeCount = 0;
	const handle: BackupFileHandle = {
		name,
		queryPermission: async () => perm,
		requestPermission: async () => {
			if (perm === "prompt") perm = "granted";
			return perm;
		},
		getFile: async () => ({ text: async () => text }),
		createWritable: async () => {
			let staged = "";
			return {
				write: async (data) => {
					staged = data;
				},
				close: async () => {
					text = staged;
					writeCount++;
				},
			};
		},
	};
	return {
		handle,
		getText: () => text,
		setPermission: (next: PermissionState) => {
			perm = next;
		},
		writes: () => writeCount,
	};
}

function memoryHandleStore(initial?: BackupFileHandle): HandleStore {
	let current = initial;
	return {
		load: async () => current,
		save: async (h) => {
			current = h;
		},
		clear: async () => {
			current = undefined;
		},
	};
}

function setup(opts?: {
	savedHandle?: BackupFileHandle;
	pickSave?: () => Promise<BackupFileHandle>;
	pickOpen?: () => Promise<BackupFileHandle>;
	seedLocal?: FinishedSession[];
}) {
	const storage = memoryStorage();
	const settings = createSettingsStore(storage);
	const history = createHistoryStore(storage);
	if (opts?.seedLocal) {
		for (const s of opts.seedLocal) history.actions.add(s);
	}
	const handles = memoryHandleStore(opts?.savedHandle);
	const pickers: FilePickers = {
		saveFile:
			opts?.pickSave ??
			(async () => {
				throw new Error("unexpected save picker call");
			}),
		openFile:
			opts?.pickOpen ??
			(async () => {
				throw new Error("unexpected open picker call");
			}),
	};
	const backup = createFileBackup({
		storage,
		handles,
		pickers,
		clock: () => 1234,
		readLocal: () => ({ settings: settings.state, history: history.state }),
		applyMerged: (data) => {
			if (data.settings) settings.actions.restore(data.settings);
			if (data.history) history.actions.replaceAll(data.history);
		},
	});
	settings.subscribe(() => backup.notifyLocalChange());
	history.subscribe(() => backup.notifyLocalChange());
	return { storage, settings, history, handles, backup };
}

describe("mergeHistory", () => {
	it("unions and deduplicates by startedAt sorted chronologically", () => {
		const s1 = session(100);
		const s2 = session(200);
		const s3 = session(300);
		expect(mergeHistory([s3, s1], [s2, s1])).toEqual([s1, s2, s3]);
		expect(mergeHistory([{ ...s1, calibration: null }], [s1])).toEqual([s1]);
	});
});

describe("fileBackup", () => {
	it("recovers a version 1 file and keeps its workout when saving calibration", async () => {
		const { workout, startedAt, endedAt, samples } = session(10);
		const older = { workout, startedAt, endedAt, samples };
		const file = mockHandle(
			"backup.json",
			JSON.stringify({
				version: 1,
				settings: {
					status: "configured",
					zoneThresholds: calibration.zoneThresholds,
				},
				history: [older],
			}),
		);
		const { history, backup, settings } = setup({
			seedLocal: [session(20)],
			pickOpen: async () => file.handle,
		});

		await backup.linkExistingFile();
		expect(backup.state.state.status).toBe("synced");
		expect(settings.state).toEqual({
			status: "incomplete",
			zoneThresholds: calibration.zoneThresholds,
		});
		expect(history.state).toEqual([
			{ ...older, calibration: null },
			session(20),
		]);
		expect(parseExport(file.getText())).toEqual({
			settings: settings.state,
			history: history.state,
		});

		settings.actions.configure(calibration);
		await backup.syncNow();
		expect(parseExport(file.getText())).toEqual({
			settings: { status: "configured", ...calibration },
			history: history.state,
		});
	});

	it("reports unsupported when pickers or handle store are absent", () => {
		const backup = createFileBackup({
			storage: memoryStorage(),
			handles: undefined,
			pickers: undefined,
			clock: () => 0,
			readLocal: () => ({ settings: { status: "unconfigured" }, history: [] }),
			applyMerged: () => undefined,
		});
		expect(backup.state.state).toEqual({ status: "unsupported" });
	});

	it("links a new file, writes current data, and ignores picker cancellation", async () => {
		const file = mockHandle("walkingpad-history.json");
		let cancelNext = true;
		const { settings, history, backup } = setup({
			seedLocal: [session(10)],
			pickSave: async () => {
				if (cancelNext) {
					cancelNext = false;
					throw new DOMException("aborted", "AbortError");
				}
				return file.handle;
			},
		});

		await backup.linkNewFile();
		expect(backup.state.state).toEqual({ status: "unlinked" });

		settings.actions.configure(calibration);
		await backup.linkNewFile();
		expect(backup.state.state).toEqual({
			status: "synced",
			fileName: "walkingpad-history.json",
			lastSyncedAt: 1234,
		});
		expect(parseExport(file.getText())).toEqual({
			settings: { status: "configured", ...calibration },
			history: history.state,
		});

		history.actions.add(session(20));
		await new Promise((r) => setTimeout(r, 0));
		expect(parseExport(file.getText()).history).toHaveLength(2);
	});

	it("tracks unsynced local workouts while permission is prompt and merges on reconnect", async () => {
		const s1 = session(10);
		const s2 = session(20);
		const diskText = serializeExport({
			settings: { status: "configured", ...calibration },
			history: [s1],
		});
		const file = mockHandle("backup.json", diskText, "prompt");
		const { history, backup, settings } = setup({
			savedHandle: file.handle,
		});

		await backup.init();
		expect(backup.state.state).toEqual({
			status: "needs-permission",
			fileName: "backup.json",
			unsynced: false,
		});

		history.actions.add(s2);
		expect(backup.state.state).toEqual({
			status: "needs-permission",
			fileName: "backup.json",
			unsynced: true,
		});

		await backup.reconnect();
		expect(backup.state.state).toEqual({
			status: "synced",
			fileName: "backup.json",
			lastSyncedAt: 1234,
		});
		expect(settings.state).toEqual({ status: "configured", ...calibration });
		expect(history.state).toEqual([s1, s2]);
		expect(parseExport(file.getText()).history).toEqual([s1, s2]);
	});

	it("surfaces an error without modifying local data if an opened file is invalid", async () => {
		const file = mockHandle("bad.json", "{not valid", "granted");
		const { history, backup } = setup({
			seedLocal: [session(10)],
			pickOpen: async () => file.handle,
		});

		await backup.linkExistingFile();
		expect(backup.state.state).toMatchObject({
			status: "error",
			fileName: "bad.json",
		});
		expect(history.state).toHaveLength(1);
		expect(file.getText()).toBe("{not valid");
	});
});
