import { parseHistory } from "./historyStore";
import { asNumber, asRecord } from "./persistence";
import type { FinishedSession } from "./sessionStore";
import { parseSettings, type SettingsState } from "./settingsStore";

const VERSION = 3;

export type ExportData = {
	settings: SettingsState;
	history: FinishedSession[];
};

export function serializeExport({ settings, history }: ExportData): string {
	return JSON.stringify({ version: VERSION, settings, history }, null, 2);
}

/** Trust boundary: the text comes from a user-chosen file. */
export function parseExport(text: string): ExportData {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (e) {
		throw new Error("file is not valid JSON", { cause: e });
	}
	const r = asRecord(raw, "export");
	const version = asNumber(r.version, "version");
	if (version !== 1 && version !== 2 && version !== VERSION) {
		throw new Error(`unsupported export version ${String(r.version)}`);
	}
	return {
		settings: parseSettings(r.settings, version),
		history: parseHistory(r.history, version),
	};
}
