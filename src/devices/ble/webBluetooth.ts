import {
	asString,
	readPersisted,
	type StorageLike,
	writePersisted,
} from "../../stores/persistence";
import { FTMS_SERVICE_UUID } from "./ftms";
import { HEART_RATE_SERVICE_UUID } from "./heartRate";
import { PAD_NAME_PREFIXES, PAD_SERVICE_UUIDS } from "./pads/registry";

export interface BleCharacteristic {
	readValue(): Promise<DataView>;
	writeValueWithResponse(value: BufferSource): Promise<void>;
	startNotifications(
		onValue: (view: DataView) => void,
	): Promise<() => Promise<void>>;
}

export interface BleConnection {
	getCharacteristic(
		serviceUuid: string,
		characteristicUuid: string,
	): Promise<BleCharacteristic>;
	getOptionalCharacteristic(
		serviceUuid: string,
		characteristicUuid: string,
	): Promise<BleCharacteristic | undefined>;
	onDisconnect(cb: () => void): () => void;
	disconnect(): void;
}

/** "pick" opens the browser's device chooser (needs a user gesture); "granted" silently reuses the device the user last picked. */
export type BleConnectMode = "pick" | "granted";

/** The id of the device the user last picked, so a later page can reconnect to it without the chooser. */
export type RememberedDevice = {
	load(): string | undefined;
	save(id: string): void;
	forget(): void;
};

export function rememberedDevice(
	storage: StorageLike,
	key: string,
): RememberedDevice {
	return {
		load: () =>
			readPersisted(storage, key, (raw) => asString(raw, "device id")),
		save: (id) => writePersisted(storage, key, id),
		forget: () => storage.removeItem(key),
	};
}

export type BleConnectStage = "picked";

export type BleTransport = (
	mode: BleConnectMode,
	onStage?: (stage: BleConnectStage) => void,
) => Promise<BleConnection>;

const GATT_CONNECT_TIMEOUT_MS = 15_000;

function isMissingGattEntry(error: unknown): boolean {
	return (
		error instanceof DOMException &&
		(error.name === "NotFoundError" || error.name === "NotSupportedError")
	);
}

function wrapCharacteristic(
	char: BluetoothRemoteGATTCharacteristic,
): BleCharacteristic {
	return {
		readValue: () => char.readValue(),
		writeValueWithResponse: (value) => char.writeValueWithResponse(value),
		async startNotifications(onValue) {
			const listener = () => {
				if (char.value) onValue(char.value);
			};
			char.addEventListener("characteristicvaluechanged", listener);
			try {
				await char.startNotifications();
			} catch (e) {
				char.removeEventListener("characteristicvaluechanged", listener);
				throw e;
			}
			return async () => {
				char.removeEventListener("characteristicvaluechanged", listener);
				await char.stopNotifications().catch(() => {});
			};
		},
	};
}

async function findRemembered(
	remembered: RememberedDevice,
): Promise<BluetoothDevice> {
	const id = remembered.load();
	if (id === undefined) throw new Error("no remembered Bluetooth device");
	const device = (await navigator.bluetooth.getDevices()).find(
		(d) => d.id === id,
	);
	if (!device) {
		throw new Error("remembered Bluetooth device is no longer approved");
	}
	return device;
}

function browserBleTransport(
	options: RequestDeviceOptions,
	remembered: RememberedDevice,
): BleTransport {
	return async (mode, onStage) => {
		if (typeof navigator === "undefined" || !("bluetooth" in navigator)) {
			throw new Error(
				"Web Bluetooth is not available in this browser (requires Google Chrome over HTTPS or localhost)",
			);
		}
		const device = await (mode === "pick"
			? navigator.bluetooth.requestDevice(options)
			: findRemembered(remembered));
		if (mode === "pick") remembered.save(device.id);
		if (!device.gatt) {
			throw new Error("selected Bluetooth device has no GATT server");
		}
		onStage?.("picked");
		// edge case: gatt.connect() can hang forever on a device that still holds a stale link
		const gattConnect = device.gatt.connect();
		let timedOut = false;
		// edge case: gatt.connect() has no abort signal, so disconnect a late server if our timeout already gave up
		void gattConnect.then(
			(s) => {
				if (timedOut && s.connected) s.disconnect();
			},
			() => {},
		);
		let timer: ReturnType<typeof setTimeout> | undefined;
		const server = await Promise.race([
			gattConnect,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					timedOut = true;
					reject(new Error("Bluetooth connection timed out"));
				}, GATT_CONNECT_TIMEOUT_MS);
			}),
		]).finally(() => clearTimeout(timer));
		const services = new Map<string, Promise<BluetoothRemoteGATTService>>();
		const getService = (uuid: string) => {
			let pending = services.get(uuid);
			if (!pending) {
				pending = server.getPrimaryService(uuid);
				services.set(uuid, pending);
			}
			return pending;
		};

		return {
			async getCharacteristic(serviceUuid, characteristicUuid) {
				const service = await getService(serviceUuid);
				const char = await service.getCharacteristic(characteristicUuid);
				return wrapCharacteristic(char);
			},
			async getOptionalCharacteristic(serviceUuid, characteristicUuid) {
				try {
					const service = await getService(serviceUuid);
					const char = await service.getCharacteristic(characteristicUuid);
					return wrapCharacteristic(char);
				} catch (e) {
					if (isMissingGattEntry(e)) return undefined;
					throw e;
				}
			},
			onDisconnect(cb) {
				device.addEventListener("gattserverdisconnected", cb);
				return () => device.removeEventListener("gattserverdisconnected", cb);
			},
			disconnect() {
				if (server.connected) server.disconnect();
			},
		};
	};
}

export function walkingPadBleTransport(
	remembered: RememberedDevice,
): BleTransport {
	return browserBleTransport(
		{
			filters: PAD_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
			optionalServices: [FTMS_SERVICE_UUID, ...PAD_SERVICE_UUIDS],
		},
		remembered,
	);
}

export function hrmBleTransport(remembered: RememberedDevice): BleTransport {
	return browserBleTransport(
		{ filters: [{ services: [HEART_RATE_SERVICE_UUID] }] },
		remembered,
	);
}
