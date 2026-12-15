import { afterEach, describe, expect, it, vi } from "vitest";
import {
	hrmBleTransport,
	type RememberedDevice,
	rememberedDevice,
	walkingPadBleTransport,
} from "./webBluetooth";

function memoryStorage() {
	const items = new Map<string, string>();
	return {
		getItem: (k: string) => items.get(k) ?? null,
		setItem: (k: string, v: string) => void items.set(k, v),
		removeItem: (k: string) => void items.delete(k),
	};
}

let gattConnects: string[] = [];

const fakeDevice = (id: string) => ({
	id,
	gatt: {
		connect: async () => {
			gattConnects.push(id);
			return {
				connected: true,
				disconnect: () => {},
				getPrimaryService: async () => {
					throw new Error("unused");
				},
			};
		},
	},
});

describe("remembered device", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		gattConnects = [];
	});

	const stubBluetooth = (picked: string, approved: string[]) => {
		const requestDevice = vi.fn(async () => fakeDevice(picked));
		vi.stubGlobal("navigator", {
			bluetooth: {
				requestDevice,
				getDevices: async () => approved.map(fakeDevice),
			},
		});
		return requestDevice;
	};

	it("saves the picked device and silently reconnects to that one, not another approved device", async () => {
		const remembered = rememberedDevice(memoryStorage(), "k");
		const requestDevice = stubBluetooth("strap-b", ["strap-a", "strap-b"]);
		const transport = hrmBleTransport(remembered);

		await transport("pick");
		expect(remembered.load()).toBe("strap-b");

		await transport("granted");
		expect(requestDevice).toHaveBeenCalledTimes(1);
		expect(gattConnects).toEqual(["strap-b", "strap-b"]);
	});

	it("rejects a silent reconnect when nothing is remembered or the device lost its approval", async () => {
		const remembered: RememberedDevice = rememberedDevice(memoryStorage(), "k");
		stubBluetooth("pad-1", []);
		const transport = walkingPadBleTransport(remembered);

		await expect(transport("granted")).rejects.toThrow(
			"no remembered Bluetooth device",
		);
		remembered.save("pad-1");
		await expect(transport("granted")).rejects.toThrow("no longer approved");
		remembered.forget();
		expect(remembered.load()).toBeUndefined();
	});
});

describe("walkingPadBleTransport", () => {
	it("emits picked stage and disconnects a late gatt.connect() after timeout", async () => {
		vi.useFakeTimers();
		let resolveGatt!: (server: {
			connected: boolean;
			disconnect: () => void;
		}) => void;
		const disconnect = vi.fn();
		const stages: string[] = [];

		vi.stubGlobal("navigator", {
			bluetooth: {
				requestDevice: async () => ({
					id: "pad",
					gatt: {
						connect: () =>
							new Promise((resolve) => {
								resolveGatt = resolve;
							}),
					},
				}),
			},
		});

		try {
			const transport = walkingPadBleTransport(
				rememberedDevice(memoryStorage(), "k"),
			);
			const caught = transport("pick", (stage) => stages.push(stage)).catch(
				(e: unknown) => e,
			);
			await Promise.resolve();
			expect(stages).toEqual(["picked"]);

			await vi.advanceTimersByTimeAsync(15_500);
			const err = await caught;
			if (!(err instanceof Error)) throw err;
			expect(err.message).toContain("timed out");

			resolveGatt({ connected: true, disconnect });
			await Promise.resolve();
			await Promise.resolve();
			expect(disconnect).toHaveBeenCalledTimes(1);
		} finally {
			vi.unstubAllGlobals();
			vi.useRealTimers();
		}
	});
});
