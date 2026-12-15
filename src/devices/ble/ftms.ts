export const FTMS_SERVICE_UUID = "00001826-0000-1000-8000-00805f9b34fb";
export const FTMS_FEATURE_UUID = "00002acc-0000-1000-8000-00805f9b34fb";
export const FTMS_TREADMILL_DATA_UUID = "00002acd-0000-1000-8000-00805f9b34fb";
export const FTMS_SPEED_RANGE_UUID = "00002ad4-0000-1000-8000-00805f9b34fb";

export const FTMS_MACHINE_STATUS_UUID = "00002ada-0000-1000-8000-00805f9b34fb";
export const FTMS_TRAINING_STATUS_UUID = "00002ad3-0000-1000-8000-00805f9b34fb";

export function parseFtmsFeatures(view: DataView): {
	machineFeatures: number;
	targetFeatures: number;
	inclineSupported: boolean;
} {
	if (view.byteLength < 8) {
		throw new Error(
			`expected >= 8 bytes for FTMS features, got ${view.byteLength}`,
		);
	}
	const machineFeatures = view.getUint32(0, true);
	const targetFeatures = view.getUint32(4, true);
	const inclineSupported =
		(machineFeatures & (1 << 3)) !== 0 || (targetFeatures & (1 << 1)) !== 0;
	return { machineFeatures, targetFeatures, inclineSupported };
}

export function parseSupportedSpeedRange(view: DataView): {
	minKmh: number;
	maxKmh: number;
	stepKmh: number;
} {
	if (view.byteLength < 6) {
		throw new Error(
			`expected >= 6 bytes for speed range, got ${view.byteLength}`,
		);
	}
	return {
		minKmh: view.getUint16(0, true) / 100,
		maxKmh: view.getUint16(2, true) / 100,
		stepKmh: view.getUint16(4, true) / 100,
	};
}
