import { createStore } from "@tanstack/store";
import { WalkingPadController } from "../controller/WalkingPadController";
import { BleHrm } from "../devices/ble/bleHrm";
import { BleWalkingPad } from "../devices/ble/bleWalkingPad";
import {
	hrmBleTransport,
	type RememberedDevice,
	rememberedDevice,
	walkingPadBleTransport,
} from "../devices/ble/webBluetooth";
import { MockHrm } from "../devices/mock/mockHrm";
import { MockWalkingPad } from "../devices/mock/mockWalkingPad";
import type {
	HeartRateMonitor,
	HrmState,
	WalkingPad,
	WalkingPadState,
} from "../devices/types";
import { parseExport, serializeExport } from "./exportData";
import {
	browserFilePickers,
	createFileBackup,
	createIdbHandleStore,
} from "./fileBackup";
import { createHistoryStore } from "./historyStore";
import {
	asString,
	readPersisted,
	type StorageLike,
	writePersisted,
} from "./persistence";
import { createSessionRunner } from "./sessionRunner";
import { createSessionStore } from "./sessionStore";
import { createSettingsStore } from "./settingsStore";
import { createSetupStore } from "./setupStore";

/** Real HR lags speed by 30-60 s. */
const MOCK_HR_TIME_CONSTANT_SEC = 40;

const MOCK_PAD_KEY = "walkingpad.mock.pad";
const MOCK_HRM_KEY = "walkingpad.mock.hrm";
const PAD_MODE_KEY = "walkingpad.padMode";
const HRM_MODE_KEY = "walkingpad.hrmMode";
const PAD_DEVICE_KEY = "walkingpad.padDeviceId";
const HRM_DEVICE_KEY = "walkingpad.hrmDeviceId";

export type DeviceMode = "mock" | "ble";

function parseDeviceMode(raw: unknown, label: string): DeviceMode {
	const value = asString(raw, label);
	if (value !== "mock" && value !== "ble") {
		throw new Error(`invalid ${label}: ${value}`);
	}
	return value;
}

type SwitchableTarget<S> = {
	readonly state: S;
	connect(): Promise<void>;
	disconnect(): Promise<void>;
	subscribe(cb: (state: S) => void): () => void;
};

function createSwitchableDevice<T extends SwitchableTarget<S>, S>(opts: {
	storage: StorageLike;
	modeKey: string;
	modeField: string;
	label: string;
	mock: T;
	ble: T;
	isSessionActive: () => boolean;
	remembered: RememberedDevice;
	/** reconnects the remembered device without the chooser */
	reconnectBle: () => Promise<void>;
	onSwitch?: (nextState: S) => void;
	onConnect?: () => Promise<void>;
}) {
	const mode = createStore<DeviceMode>(
		readPersisted(opts.storage, opts.modeKey, (raw) =>
			parseDeviceMode(raw, opts.modeField),
		) ?? "ble",
	);
	const connecting = createStore<boolean>(false);
	const active = (): T => (mode.state === "ble" ? opts.ble : opts.mock);

	const subscribers = new Set<(state: S) => void>();
	const forward = (source: DeviceMode) => (state: S) => {
		if (mode.state !== source) return;
		for (const cb of subscribers) cb(state);
	};
	opts.mock.subscribe(forward("mock"));
	opts.ble.subscribe(forward("ble"));

	const base: SwitchableTarget<S> = {
		get state() {
			return active().state;
		},
		connect: () => active().connect(),
		// a deliberate disconnect means "stop using this device", so a reload must not bring it back
		disconnect: () => {
			if (mode.state === "ble") opts.remembered.forget();
			return active().disconnect();
		},
		subscribe(cb) {
			subscribers.add(cb);
			return () => {
				subscribers.delete(cb);
			};
		},
	};

	return {
		mode,
		connecting,
		active,
		base,
		setMode(nextMode: DeviceMode) {
			if (opts.isSessionActive()) {
				throw new Error(
					`cannot switch ${opts.label} while a workout is running`,
				);
			}
			if (connecting.state) {
				throw new Error(`cannot switch ${opts.label} while connecting`);
			}
			if (nextMode === mode.state) return;
			if (mode.state === "ble") void opts.ble.disconnect();
			writePersisted(opts.storage, opts.modeKey, nextMode);
			mode.setState(() => nextMode);
			const nextState = active().state;
			opts.onSwitch?.(nextState);
			for (const cb of subscribers) cb(nextState);
		},
		async connect() {
			connecting.setState(() => true);
			try {
				await base.connect();
				await opts.onConnect?.();
			} finally {
				connecting.setState(() => false);
			}
		},
		/** A new page has no BLE link; reconnect the remembered device without a user gesture, else the Connect button asks for one. */
		restore() {
			if (mode.state !== "ble" || opts.remembered.load() === undefined) return;
			connecting.setState(() => true);
			opts
				.reconnectBle()
				.then(() => opts.onConnect?.())
				.catch((e: unknown) =>
					console.warn(`silent ${opts.label} reconnect failed`, e),
				)
				.finally(() => connecting.setState(() => false));
		},
	};
}

function createApp() {
	// invariant: stores persist to localStorage, so this must never run during SSR
	if (typeof window === "undefined") {
		throw new Error("getApp() is client-only");
	}
	const storage = window.localStorage;
	const settings = createSettingsStore(storage);
	const setup = createSetupStore(storage);
	const session = createSessionStore(storage);
	const history = createHistoryStore(storage);
	const fileBackup = createFileBackup({
		storage,
		handles:
			typeof window.indexedDB !== "undefined"
				? createIdbHandleStore(window.indexedDB)
				: undefined,
		pickers: browserFilePickers(),
		clock: Date.now,
		readLocal: () => ({ settings: settings.state, history: history.state }),
		applyMerged: (data) => {
			if (data.settings) settings.actions.restore(data.settings);
			if (data.history) history.actions.replaceAll(data.history);
		},
	});
	settings.subscribe(() => fileBackup.notifyLocalChange());
	history.subscribe(() => fileBackup.notifyLocalChange());
	void fileBackup.init();
	const isSessionRunning = () => session.state.status === "running";
	const isSessionActive = () =>
		session.state.status === "running" || session.state.status === "paused";

	const mockPad = new MockWalkingPad(Date.now, storage, MOCK_PAD_KEY);
	const rememberedPad = rememberedDevice(storage, PAD_DEVICE_KEY);
	const blePad = new BleWalkingPad(walkingPadBleTransport(rememberedPad));
	const padDevice = createSwitchableDevice<WalkingPad, WalkingPadState>({
		storage,
		modeKey: PAD_MODE_KEY,
		modeField: "padMode",
		label: "walking pad",
		mock: mockPad,
		ble: blePad,
		isSessionActive,
		remembered: rememberedPad,
		reconnectBle: () => blePad.connect("granted"),
		onSwitch: (nextState) =>
			controller.adopt({ speed: 0, incline: nextState.incline }),
		onConnect: async () => {
			if (isSessionRunning()) await runner.resume();
		},
	});

	const pad: WalkingPad = {
		get state() {
			return padDevice.active().state;
		},
		connect: () => padDevice.base.connect(),
		disconnect: () => padDevice.base.disconnect(),
		setTargetSpeed: (kmh) => padDevice.active().setTargetSpeed(kmh),
		setTargetIncline: (pct) => padDevice.active().setTargetIncline(pct),
		start: () => padDevice.active().start(),
		stop: () => padDevice.active().stop(),
		subscribe: (cb) => padDevice.base.subscribe(cb),
	};

	const mockHrm = new MockHrm(
		pad,
		MOCK_HR_TIME_CONSTANT_SEC,
		Date.now,
		Math.random,
		storage,
		MOCK_HRM_KEY,
	);
	const rememberedHrm = rememberedDevice(storage, HRM_DEVICE_KEY);
	const bleHrm = new BleHrm(hrmBleTransport(rememberedHrm));
	const hrmDevice = createSwitchableDevice<HeartRateMonitor, HrmState>({
		storage,
		modeKey: HRM_MODE_KEY,
		modeField: "hrmMode",
		label: "heart-rate monitor",
		mock: mockHrm,
		ble: bleHrm,
		isSessionActive,
		remembered: rememberedHrm,
		reconnectBle: () => bleHrm.connect("granted"),
	});
	const hrm: HeartRateMonitor = hrmDevice.base;

	const controller = new WalkingPadController(pad, { speed: 0, incline: 0 });
	/** the last background loop failure, shown to the user until dismissed; the loops run unattended */
	const loopError = createStore<string | undefined>(undefined);
	const onError = (error: unknown) => {
		console.error("session loop failed", error);
		loopError.setState(() =>
			error instanceof Error ? error.message : String(error),
		);
	};
	const updateMocks = () => {
		if (padDevice.mode.state === "mock") mockPad.update();
		if (hrmDevice.mode.state === "mock") mockHrm.update();
	};
	window.setInterval(updateMocks, 1000);
	const runner = createSessionRunner({
		pad,
		hrm,
		controller,
		updateDevices: updateMocks,
		settings,
		session,
		history,
		saveToHistory: () =>
			padDevice.mode.state === "ble" && hrmDevice.mode.state === "ble",
		clock: Date.now,
		every: (fn, ms) => {
			const id = window.setInterval(fn, ms);
			return () => window.clearInterval(id);
		},
		onError,
	});
	// restored from storage after a reload
	if (isSessionRunning() && pad.state.connection.status === "connected") {
		runner.resume().catch(onError);
	} else {
		padDevice.restore();
	}
	hrmDevice.restore();
	return {
		pad,
		padMode: padDevice.mode,
		padConnecting: padDevice.connecting,
		hrm,
		hrmMode: hrmDevice.mode,
		hrmConnecting: hrmDevice.connecting,
		controller,
		settings,
		setup,
		session,
		history,
		fileBackup,
		runner,
		loopError,
		rememberedPad,
		padLog: () => blePad.log,
		hrmLog: () => bleHrm.log,
		inclineSupported: () =>
			padDevice.mode.state === "ble" ? blePad.inclineSupported : true,
		setPadMode: (mode: DeviceMode) => padDevice.setMode(mode),
		setHrmMode: (mode: DeviceMode) => hrmDevice.setMode(mode),
		connectPad: () => padDevice.connect(),
		connectHrm: () => hrmDevice.connect(),
		exportData: () =>
			serializeExport({ settings: settings.state, history: history.state }),
		/** Replaces history (and settings, when the file has them); rejects while a workout is active. */
		importData: (text: string) => {
			if (isSessionActive()) {
				throw new Error("cannot import while a workout is active");
			}
			const data = parseExport(text);
			if (
				data.settings.status === "configured" ||
				(data.settings.status === "incomplete" &&
					settings.state.status !== "configured")
			) {
				settings.actions.restore(data.settings);
			}
			history.actions.replaceAll(data.history);
		},
		/** debug view toggle */
		setHrmDropout: (dropout: boolean) => mockHrm.setDropout(dropout),
	};
}

let app: ReturnType<typeof createApp> | undefined;

/** Lazily built, client-only composition root. */
export function getApp() {
	app ??= createApp();
	return app;
}
