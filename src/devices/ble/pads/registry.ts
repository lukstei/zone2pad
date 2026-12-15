import type { BleConnection } from "../webBluetooth";
import type { PadProfile } from "./types";
import { urevo } from "./urevo/urevo";

const PAD_PROFILES: readonly PadProfile[] = [urevo];

const DEVICE_INFO_SERVICE_UUID = "0000180a-0000-1000-8000-00805f9b34fb";
const MANUFACTURER_NAME_UUID = "00002a29-0000-1000-8000-00805f9b34fb";
const MODEL_NUMBER_UUID = "00002a24-0000-1000-8000-00805f9b34fb";

export const PAD_NAME_PREFIXES = PAD_PROFILES.map((p) => p.namePrefix);

export const PAD_SERVICE_UUIDS = [
	DEVICE_INFO_SERVICE_UUID,
	...PAD_PROFILES.flatMap((p) => [
		p.serviceUuid,
		...p.probeNotify.map((n) => n.serviceUuid),
	]),
];

/** the advertised name only narrows the chooser; the profile is picked from what the pad reports about itself */
export async function identifyPad(conn: BleConnection): Promise<PadProfile> {
	const read = async (uuid: string) => {
		const char = await conn.getCharacteristic(DEVICE_INFO_SERVICE_UUID, uuid);
		return new TextDecoder().decode(await char.readValue());
	};
	const manufacturer = await read(MANUFACTURER_NAME_UUID);
	const model = await read(MODEL_NUMBER_UUID);
	const profile = PAD_PROFILES.find(
		(p) => p.manufacturer === manufacturer && p.models.includes(model),
	);
	if (!profile) {
		throw new Error(`unsupported walking pad: ${manufacturer} ${model}`);
	}
	return profile;
}
