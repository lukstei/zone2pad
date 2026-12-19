import { describe, expect, it } from "vitest";
import { memoryStorage } from "../testing/memoryStorage";
import { parseExport, serializeExport } from "./exportData";
import { createHistoryStore } from "./historyStore";
import { averageHr, currentZone, distanceKm } from "./selectors";
import { createSessionStore } from "./sessionStore";
import { createSettingsStore } from "./settingsStore";
import { createSetupStore, DEFAULT_WORKOUT_SETUP } from "./setupStore";

const calibration = { zoneThresholds: { z1z2: 110, z2z3: 130 }, restingHr: 57 };

const entry = {
	workout: {
		id: "w",
		durationSec: 60,
		startSpeed: 4,
		incline: 0,
		warmupSec: 10,
	},
	calibration,
	startedAt: 1,
	endedAt: 2,
	samples: [{ t: 10, hr: 100, speed: 4, incline: 0 }],
};

const legacySettings = {
	status: "configured",
	zoneThresholds: calibration.zoneThresholds,
};
const legacyEntry = {
	workout: entry.workout,
	startedAt: entry.startedAt,
	endedAt: entry.endedAt,
	samples: entry.samples,
};
const recoveredSettings = {
	status: "incomplete",
	zoneThresholds: calibration.zoneThresholds,
};
const recoveredEntry = { ...legacyEntry, calibration: null };

describe("persistence", () => {
	it("loads pre-calibration browser data without rewriting it", () => {
		const settingsText = JSON.stringify(legacySettings);
		const historyText = JSON.stringify([
			legacyEntry,
			{ ...entry, startedAt: 2 },
		]);
		const storage = memoryStorage({
			"walkingpad.settings": settingsText,
			"walkingpad.history": historyText,
		});
		const settings = createSettingsStore(storage);
		const history = createHistoryStore(storage);
		expect(settings.state).toEqual(recoveredSettings);
		expect(history.state).toEqual([recoveredEntry, { ...entry, startedAt: 2 }]);
		expect(storage.getItem("walkingpad.settings")).toBe(settingsText);
		expect(storage.getItem("walkingpad.history")).toBe(historyText);

		settings.actions.configure(calibration);
		history.actions.replaceAll(history.state);
		expect(createSettingsStore(storage).state).toEqual({
			status: "configured",
			...calibration,
		});
		expect(createHistoryStore(storage).state[0]).toEqual(recoveredEntry);
	});

	it("settings start unconfigured and survive a reload", () => {
		const storage = memoryStorage();
		const settings = createSettingsStore(storage);
		expect(settings.state).toEqual({ status: "unconfigured" });
		settings.actions.configure(calibration);
		expect(createSettingsStore(storage).state).toEqual({
			status: "configured",
			...calibration,
		});
		expect(() =>
			settings.actions.configure({
				...calibration,
				zoneThresholds: { z1z2: 130, z2z3: 110 },
			}),
		).toThrow();
		expect(() =>
			settings.actions.configure({ ...calibration, restingHr: 110 }),
		).toThrow("restingHr");
	});

	it("history round-trips", () => {
		const storage = memoryStorage();
		createHistoryStore(storage).actions.add(entry);
		expect(createHistoryStore(storage).state).toEqual([entry]);
	});

	it("remove deletes a matching entry and persists", () => {
		const storage = memoryStorage();
		const history = createHistoryStore(storage);
		const second = { ...entry, startedAt: 10, endedAt: 20 };
		history.actions.add(entry);
		history.actions.add(second);
		history.actions.remove(entry.startedAt);
		expect(history.state).toEqual([second]);
		expect(createHistoryStore(storage).state).toEqual([second]);
	});

	it("rejects malformed persisted data", () => {
		const bad = [
			"{not json",
			"{}",
			JSON.stringify([{ ...entry, samples: [{ t: 1 }] }]),
			JSON.stringify([{ ...entry, startedAt: "x" }]),
			JSON.stringify([
				{
					...entry,
					workout: { id: "w", durationSec: 60, startSpeed: 4, warmupSec: 10 },
				},
			]),
		];
		for (const text of bad) {
			expect(() =>
				createHistoryStore(memoryStorage({ "walkingpad.history": text })),
			).toThrow("invalid");
		}
		expect(() =>
			createSettingsStore(
				memoryStorage({
					"walkingpad.settings": JSON.stringify({
						status: "configured",
						zoneThresholds: { z1z2: "a" },
					}),
				}),
			),
		).toThrow("invalid");
	});
});

describe("active session persistence", () => {
	const KEY = "walkingpad.activeSession";
	const sample = { t: 10, hr: 100, speed: 4, incline: 0 };

	it("persists on start and every sample, restores as running, clears on finish", () => {
		const storage = memoryStorage();
		const session = createSessionStore(storage);
		expect(session.state).toEqual({ status: "idle" });
		session.actions.start(entry.workout, calibration, 5);
		expect(createSessionStore(storage).state).toEqual({
			status: "running",
			workout: entry.workout,
			calibration,
			startedAt: 5,
			samples: [],
			target: { speed: 4, incline: 0 },
		});
		session.actions.addSample(sample);
		session.actions.setTarget({ speed: 4.5, incline: 0 });
		expect(createSessionStore(storage).state).toMatchObject({
			target: { speed: 4.5, incline: 0 },
		});
		expect(createSessionStore(storage).state).toMatchObject({
			status: "running",
			samples: [sample],
		});
		session.actions.finish(9);
		expect(storage.getItem(KEY)).toBeNull();
		expect(createSessionStore(storage).state).toEqual({ status: "idle" });
	});

	it("rejects corrupt active-session data", () => {
		for (const text of [
			"{not json",
			"{}",
			JSON.stringify({ workout: entry.workout, startedAt: 1, samples: [{}] }),
		]) {
			expect(() => createSessionStore(memoryStorage({ [KEY]: text }))).toThrow(
				`persisted "${KEY}" is invalid`,
			);
		}
	});
});

describe("selectors", () => {
	const samples = [
		{ t: 0, hr: 100, speed: 4, incline: 0 },
		{ t: 10, hr: 140, speed: 4, incline: 0 },
	];
	it("derive zone, distance and average", () => {
		expect({
			zone: currentZone(samples, { z1z2: 110, z2z3: 130 }),
			none: currentZone([], { z1z2: 110, z2z3: 130 }),
			avg: averageHr(samples),
			afterWarmup: averageHr(samples.slice(1)),
			noAvg: averageHr([]),
		}).toEqual({
			zone: 3,
			none: undefined,
			avg: 120,
			afterWarmup: 140,
			noAvg: undefined,
		});
		expect(distanceKm(samples)).toBeCloseTo((4 * 10) / 3600);
		expect(
			distanceKm([
				{ t: 0, hr: 100, speed: 4, incline: 0 },
				{ t: 900, hr: 140, speed: 4, incline: 0 },
			]),
		).toBe(0);
	});
});

describe("export / import", () => {
	it("converts version 1 and round-trips incomplete calibration", () => {
		const v1 = { version: 1, settings: legacySettings, history: [legacyEntry] };
		const recovered = parseExport(JSON.stringify(v1));
		expect(recovered).toEqual({
			settings: recoveredSettings,
			history: [recoveredEntry],
		});
		expect(parseExport(serializeExport(recovered))).toEqual(recovered);
		for (const version of [2, 3]) {
			expect(() => parseExport(JSON.stringify({ ...v1, version }))).toThrow();
		}
		expect(() =>
			parseExport(
				JSON.stringify({
					...v1,
					settings: { ...legacySettings, restingHr: null },
				}),
			),
		).toThrow();
	});
	it("round-trips settings and history and rejects bad files", () => {
		const data = {
			settings: {
				status: "configured" as const,
				...calibration,
			},
			history: [entry],
		};
		expect(parseExport(serializeExport(data))).toEqual(data);
		expect(parseExport(JSON.stringify({ version: 2, ...data }))).toEqual(data);
		expect(() => parseExport("{nope")).toThrow("valid JSON");
		expect(() => parseExport(JSON.stringify({ version: 99 }))).toThrow(
			"version",
		);
		expect(() =>
			parseExport(
				JSON.stringify({ version: 2, settings: data.settings, history: [{}] }),
			),
		).toThrow();
	});

	it("replaceAll swaps history and persists", () => {
		const storage = memoryStorage();
		const history = createHistoryStore(storage);
		history.actions.add(entry);
		history.actions.replaceAll([{ ...entry, startedAt: 5 }]);
		expect(createHistoryStore(storage).state).toEqual([
			{ ...entry, startedAt: 5 },
		]);
	});
});

describe("pause", () => {
	it("shifts startedAt on resume and persists paused state", () => {
		const storage = memoryStorage();
		const session = createSessionStore(storage);
		session.actions.start(entry.workout, calibration, 1000);
		session.actions.pause(5000);
		expect(createSessionStore(storage).state).toMatchObject({
			status: "paused",
			pausedAt: 5000,
		});
		session.actions.resume(9000);
		expect(session.state).toMatchObject({ status: "running", startedAt: 5000 });
	});
});

describe("workout setup persistence", () => {
	it("defaults to 60 min / 4 km/h / 6 % / 5 min warm-up and survives a reload", () => {
		const storage = memoryStorage();
		const setup = createSetupStore(storage);
		expect(setup.state).toEqual(DEFAULT_WORKOUT_SETUP);
		expect(setup.state).toEqual({
			durationMin: 60,
			startSpeed: 4,
			incline: 6,
			warmupMin: 5,
		});
		const next = { durationMin: 45, startSpeed: 4.5, incline: 0, warmupMin: 3 };
		setup.actions.update(next);
		expect(createSetupStore(storage).state).toEqual(next);
	});

	it("rejects invalid updates and malformed persisted setup", () => {
		const setup = createSetupStore(memoryStorage());
		expect(() =>
			setup.actions.update({
				durationMin: 5,
				startSpeed: 4,
				incline: 6,
				warmupMin: 5,
			}),
		).toThrow("invalid workout setup");
		expect(() =>
			setup.actions.update({
				durationMin: 60,
				startSpeed: 6,
				incline: 6,
				warmupMin: 5,
			}),
		).toThrow("invalid workout setup");
		for (const text of [
			"{not json",
			"{}",
			JSON.stringify({
				durationMin: 0,
				startSpeed: 4,
				incline: 6,
				warmupMin: 0,
			}),
		]) {
			expect(() =>
				createSetupStore(memoryStorage({ "walkingpad.setup": text })),
			).toThrow('persisted "walkingpad.setup" is invalid');
		}
	});
});
