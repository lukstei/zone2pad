import { describe, expect, it } from "vitest";
import type { BleConnection } from "../webBluetooth";
import { identifyPad } from "./registry";
import { urevo } from "./urevo/urevo";

const connReporting = (manufacturer: string, model: string): BleConnection => {
	const values = new Map([
		["00002a29-0000-1000-8000-00805f9b34fb", manufacturer],
		["00002a24-0000-1000-8000-00805f9b34fb", model],
	]);
	return {
		getCharacteristic: async (_service, uuid) => ({
			readValue: async () =>
				new DataView(new TextEncoder().encode(values.get(uuid)).buffer),
			writeValueWithResponse: async () => {},
			startNotifications: async () => async () => {},
		}),
		getOptionalCharacteristic: async () => undefined,
		onDisconnect: () => () => {},
		disconnect: () => {},
	};
};

describe("identifyPad", () => {
	it("matches the manufacturer and model the pad reports", async () => {
		await expect(identifyPad(connReporting("UREVO", "URTM051"))).resolves.toBe(
			urevo,
		);
	});

	it.each([
		["UREVO", "URTM059"],
		["KingSmith", "URTM051"],
	])("rejects %s %s", async (manufacturer, model) => {
		await expect(
			identifyPad(connReporting(manufacturer, model)),
		).rejects.toThrow(`unsupported walking pad: ${manufacturer} ${model}`);
	});
});
