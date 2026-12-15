import { createStore } from "@tanstack/store";
import { parseExport, serializeExport } from "./exportData";
import type { StorageLike } from "./persistence";
import type { FinishedSession } from "./sessionStore";
import type { SettingsState } from "./settingsStore";

const DIRTY_KEY = "walkingpad.backupDirty";
const IDB_NAME = "walkingpad-fs";
const IDB_STORE = "handles";
const IDB_HANDLE_KEY = "backup-file";
const SUGGESTED_FILE_NAME = "walkingpad-history.json";

export type BackupFileHandle = {
	readonly name: string;
	queryPermission(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
	requestPermission(descriptor: {
		mode: "readwrite";
	}): Promise<PermissionState>;
	getFile(): Promise<{ text(): Promise<string> }>;
	createWritable(): Promise<{
		write(data: string): Promise<void>;
		close(): Promise<void>;
	}>;
};

export type HandleStore = {
	load(): Promise<BackupFileHandle | undefined>;
	save(handle: BackupFileHandle): Promise<void>;
	clear(): Promise<void>;
};

export type FilePickers = {
	saveFile(suggestedName: string): Promise<BackupFileHandle>;
	openFile(): Promise<BackupFileHandle>;
};

export type FileBackupState =
	| { status: "unsupported" }
	| { status: "unlinked" }
	| { status: "needs-permission"; fileName: string; unsynced: boolean }
	| { status: "synced"; fileName: string; lastSyncedAt: number }
	| { status: "error"; fileName?: string; message: string; unsynced: boolean };

type FilePickerOptions = {
	suggestedName?: string;
	types?: Array<{
		description: string;
		accept: Record<string, string[]>;
	}>;
};

declare global {
	interface Window {
		showSaveFilePicker?: (
			options?: FilePickerOptions,
		) => Promise<BackupFileHandle>;
		showOpenFilePicker?: (
			options?: FilePickerOptions & { multiple?: boolean },
		) => Promise<BackupFileHandle[]>;
	}
}

function isAbortError(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"name" in error &&
		error.name === "AbortError"
	);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isBackupFileHandle(value: unknown): value is BackupFileHandle {
	return (
		typeof value === "object" &&
		value !== null &&
		"name" in value &&
		typeof value.name === "string" &&
		"queryPermission" in value &&
		typeof value.queryPermission === "function" &&
		"requestPermission" in value &&
		typeof value.requestPermission === "function" &&
		"getFile" in value &&
		typeof value.getFile === "function" &&
		"createWritable" in value &&
		typeof value.createWritable === "function"
	);
}

/** IndexedDB persists FileSystemFileHandle objects across reloads (localStorage only stores strings). */
export function createIdbHandleStore(idb: IDBFactory): HandleStore {
	function openDb(): Promise<IDBDatabase> {
		return new Promise((resolve, reject) => {
			const req = idb.open(IDB_NAME, 1);
			req.onupgradeneeded = () => {
				if (!req.result.objectStoreNames.contains(IDB_STORE)) {
					req.result.createObjectStore(IDB_STORE);
				}
			};
			req.onsuccess = () => resolve(req.result);
			req.onerror = () =>
				reject(req.error ?? new Error("failed to open IndexedDB"));
		});
	}

	async function run<T>(
		mode: IDBTransactionMode,
		op: (store: IDBObjectStore) => IDBRequest<T>,
	): Promise<T> {
		const db = await openDb();
		try {
			return await new Promise<T>((resolve, reject) => {
				const tx = db.transaction(IDB_STORE, mode);
				const req = op(tx.objectStore(IDB_STORE));
				req.onsuccess = () => resolve(req.result);
				req.onerror = () =>
					reject(req.error ?? new Error("IndexedDB request failed"));
			});
		} finally {
			db.close();
		}
	}

	return {
		async load() {
			const raw: unknown = await run("readonly", (s) => s.get(IDB_HANDLE_KEY));
			return isBackupFileHandle(raw) ? raw : undefined;
		},
		async save(handle) {
			await run("readwrite", (s) => s.put(handle, IDB_HANDLE_KEY));
		},
		async clear() {
			await run("readwrite", (s) => s.delete(IDB_HANDLE_KEY));
		},
	};
}

export function browserFilePickers(): FilePickers | undefined {
	if (
		typeof window === "undefined" ||
		typeof window.showSaveFilePicker !== "function" ||
		typeof window.showOpenFilePicker !== "function"
	) {
		return undefined;
	}
	const save = window.showSaveFilePicker.bind(window);
	const open = window.showOpenFilePicker.bind(window);
	const jsonType = {
		description: "WalkingPad workout backup (JSON)",
		accept: { "application/json": [".json"] },
	};
	return {
		saveFile: (suggestedName) => save({ suggestedName, types: [jsonType] }),
		openFile: async () => {
			const [handle] = await open({ multiple: false, types: [jsonType] });
			if (!handle) throw new Error("no file selected");
			return handle;
		},
	};
}

/** Union merge by startedAt so neither cleared browser storage nor offline workouts can drop history. */
export function mergeHistory(
	local: FinishedSession[],
	disk: FinishedSession[],
): FinishedSession[] {
	const byStart = new Map<number, FinishedSession>();
	for (const entry of disk) byStart.set(entry.startedAt, entry);
	for (const entry of local) {
		// edge case: a recovered copy may lack the snapshot present in the backup
		if (entry.calibration === null && byStart.get(entry.startedAt)?.calibration)
			continue;
		byStart.set(entry.startedAt, entry);
	}
	return [...byStart.values()].sort((a, b) => a.startedAt - b.startedAt);
}

type FileBackupDeps = {
	storage: StorageLike;
	handles: HandleStore | undefined;
	pickers: FilePickers | undefined;
	clock: () => number;
	readLocal: () => { settings: SettingsState; history: FinishedSession[] };
	applyMerged: (data: {
		history?: FinishedSession[];
		settings?: Exclude<SettingsState, { status: "unconfigured" }>;
	}) => void;
};

export function createFileBackup(deps: FileBackupDeps) {
	const supported = deps.handles !== undefined && deps.pickers !== undefined;
	const store = createStore<FileBackupState>(
		supported ? { status: "unlinked" } : { status: "unsupported" },
	);

	let activeHandle: BackupFileHandle | undefined;
	let writeChain: Promise<void> = Promise.resolve();
	let applyingRemote = false;

	const isDirty = () => deps.storage.getItem(DIRTY_KEY) === "1";
	const setDirty = (dirty: boolean) => {
		if (dirty) deps.storage.setItem(DIRTY_KEY, "1");
		else deps.storage.removeItem(DIRTY_KEY);
	};

	function enqueueWrite(task: () => Promise<void>): Promise<void> {
		const next = writeChain.then(task, task);
		writeChain = next.catch(() => undefined);
		return next;
	}

	async function writeLocalToHandle(handle: BackupFileHandle): Promise<void> {
		const text = serializeExport(deps.readLocal());
		const writable = await handle.createWritable();
		await writable.write(text);
		await writable.close();
		setDirty(false);
		store.setState(() => ({
			status: "synced",
			fileName: handle.name,
			lastSyncedAt: deps.clock(),
		}));
	}

	async function reconcileWithHandle(handle: BackupFileHandle): Promise<void> {
		const file = await handle.getFile();
		const text = (await file.text()).trim();
		if (text.length === 0) {
			await writeLocalToHandle(handle);
			return;
		}
		const disk = parseExport(text);
		const local = deps.readLocal();
		const mergedHistory = mergeHistory(local.history, disk.history);
		const localEntries = new Set(local.history);
		const historyChanged = mergedHistory.some(
			(entry) => !localEntries.has(entry),
		);
		const adoptSettings =
			disk.settings.status !== "unconfigured" &&
			(local.settings.status === "unconfigured" ||
				(local.settings.status === "incomplete" &&
					disk.settings.status === "configured"))
				? disk.settings
				: undefined;

		if (historyChanged || adoptSettings !== undefined) {
			applyingRemote = true;
			try {
				deps.applyMerged({
					history: historyChanged ? mergedHistory : undefined,
					settings: adoptSettings,
				});
			} finally {
				applyingRemote = false;
			}
		}

		const after = deps.readLocal();
		const serialized = serializeExport(after);
		if (
			after.history.length !== disk.history.length ||
			serialized !== serializeExport(disk)
		) {
			await writeLocalToHandle(handle);
		} else {
			setDirty(false);
			store.setState(() => ({
				status: "synced",
				fileName: handle.name,
				lastSyncedAt: deps.clock(),
			}));
		}
	}

	async function syncHandle(
		handle: BackupFileHandle,
		mode: "query" | "request",
	): Promise<void> {
		try {
			const perm =
				mode === "request"
					? await handle.requestPermission({ mode: "readwrite" })
					: await handle.queryPermission({ mode: "readwrite" });
			if (perm === "granted") {
				await enqueueWrite(() => reconcileWithHandle(handle));
				return;
			}
			if (perm === "prompt") {
				store.setState(() => ({
					status: "needs-permission",
					fileName: handle.name,
					unsynced: isDirty(),
				}));
				return;
			}
			store.setState(() => ({
				status: "error",
				fileName: handle.name,
				message: "File write permission denied by browser.",
				unsynced: isDirty(),
			}));
		} catch (e) {
			store.setState(() => ({
				status: "error",
				fileName: handle.name,
				message: errorMessage(e),
				unsynced: isDirty(),
			}));
		}
	}

	return {
		state: store,

		async init(): Promise<void> {
			if (!deps.handles) return;
			try {
				const handle = await deps.handles.load();
				if (!handle) {
					setDirty(false);
					store.setState(() => ({ status: "unlinked" }));
					return;
				}
				activeHandle = handle;
				await syncHandle(handle, "query");
			} catch (e) {
				store.setState(() => ({
					status: "error",
					message: errorMessage(e),
					unsynced: isDirty(),
				}));
			}
		},

		async linkNewFile(): Promise<void> {
			if (!deps.pickers || !deps.handles) return;
			let handle: BackupFileHandle;
			try {
				handle = await deps.pickers.saveFile(SUGGESTED_FILE_NAME);
			} catch (e) {
				if (isAbortError(e)) return;
				store.setState(() => ({
					status: "error",
					fileName: activeHandle?.name,
					message: errorMessage(e),
					unsynced: isDirty(),
				}));
				return;
			}
			try {
				await deps.handles.save(handle);
				activeHandle = handle;
				await enqueueWrite(() => writeLocalToHandle(handle));
			} catch (e) {
				store.setState(() => ({
					status: "error",
					fileName: handle.name,
					message: errorMessage(e),
					unsynced: true,
				}));
			}
		},

		async linkExistingFile(): Promise<void> {
			if (!deps.pickers || !deps.handles) return;
			let handle: BackupFileHandle;
			try {
				handle = await deps.pickers.openFile();
			} catch (e) {
				if (isAbortError(e)) return;
				store.setState(() => ({
					status: "error",
					fileName: activeHandle?.name,
					message: errorMessage(e),
					unsynced: isDirty(),
				}));
				return;
			}
			try {
				await deps.handles.save(handle);
				activeHandle = handle;
				await syncHandle(handle, "request");
			} catch (e) {
				store.setState(() => ({
					status: "error",
					fileName: handle.name,
					message: errorMessage(e),
					unsynced: isDirty(),
				}));
			}
		},

		async reconnect(): Promise<void> {
			if (!activeHandle) return;
			await syncHandle(activeHandle, "request");
		},

		async syncNow(): Promise<void> {
			if (!activeHandle) return;
			await syncHandle(activeHandle, "request");
		},

		async unlink(): Promise<void> {
			activeHandle = undefined;
			setDirty(false);
			await deps.handles?.clear();
			store.setState(() =>
				supported ? { status: "unlinked" } : { status: "unsupported" },
			);
		},

		notifyLocalChange(): void {
			if (applyingRemote || !activeHandle) return;
			const handle = activeHandle;
			const current = store.state;
			if (current.status === "needs-permission") {
				setDirty(true);
				store.setState(() => ({ ...current, unsynced: true }));
				return;
			}
			setDirty(true);
			void enqueueWrite(async () => {
				try {
					const perm = await handle.queryPermission({ mode: "readwrite" });
					if (perm !== "granted") {
						store.setState(() => ({
							status: "needs-permission",
							fileName: handle.name,
							unsynced: true,
						}));
						return;
					}
					await writeLocalToHandle(handle);
				} catch (e) {
					store.setState(() => ({
						status: "error",
						fileName: handle.name,
						message: errorMessage(e),
						unsynced: true,
					}));
				}
			});
		},
	};
}
