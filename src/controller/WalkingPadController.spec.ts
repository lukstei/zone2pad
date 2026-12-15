import { describe, expect, it } from "vitest";
import type { WalkingPad, WalkingPadState } from "../devices/types";
import { MAX_INCLINE_ACCEL, MAX_SPEED_ACCEL } from "../domain/constants";
import { WalkingPadController } from "./WalkingPadController";

const fakePad = (fail = false) => {
	const sent: { speed: number[]; incline: number[]; stops: number } = {
		speed: [],
		incline: [],
		stops: 0,
	};
	const pad: WalkingPad = {
		state: {
			connection: { status: "connected" },
			belt: { status: "stopped" },
			incline: 0,
		} satisfies WalkingPadState,
		connect: async () => {},
		disconnect: async () => {},
		start: async () => {},
		stop: async () => {
			sent.stops++;
		},
		setTargetSpeed: async (kmh) => {
			if (fail) throw new Error("disconnected");
			sent.speed.push(kmh);
		},
		setTargetIncline: async (pct) => {
			if (fail) throw new Error("disconnected");
			sent.incline.push(pct);
		},
		subscribe: () => () => {},
	};
	return { pad, sent };
};

describe("WalkingPadController", () => {
	it("limits each tick to the accel limits", async () => {
		const { pad, sent } = fakePad();
		const c = new WalkingPadController(pad, { speed: 4, incline: 0 });
		c.setTarget({ speed: 6, incline: 5 });
		await c.tick(1);
		expect(sent.speed[0]).toBeCloseTo(4 + MAX_SPEED_ACCEL);
		expect(sent.incline[0]).toBeCloseTo(MAX_INCLINE_ACCEL);
	});

	it("converges to the target without overshoot, up and down", async () => {
		const { pad, sent } = fakePad();
		const c = new WalkingPadController(pad, { speed: 4, incline: 2 });
		c.setTarget({ speed: 4.35, incline: 1.7 });
		for (let i = 0; i < 20; i++) await c.tick(1);
		expect(c.state).toEqual({
			speed: 4.35,
			incline: 1.7,
			targetSpeed: 4.35,
			targetIncline: 1.7,
		});
		expect(Math.max(...sent.speed)).toBe(4.35);
		expect(Math.min(...sent.incline)).toBe(1.7);
	});

	it("sends nothing when already at target", async () => {
		const { pad, sent } = fakePad();
		const c = new WalkingPadController(pad, { speed: 4, incline: 0 });
		await c.tick(1);
		expect(sent).toEqual({ speed: [], incline: [], stops: 0 });
	});

	it("stop halts the pad and zeroes speed", async () => {
		const { pad, sent } = fakePad();
		const c = new WalkingPadController(pad, { speed: 4, incline: 0 });
		await c.stop();
		expect(sent.stops).toBe(1);
		expect(c.state.speed).toBe(0);
		expect(c.state.targetSpeed).toBe(0);
	});

	it("rethrows pad errors with cause and keeps state unchanged", async () => {
		const { pad } = fakePad(true);
		const c = new WalkingPadController(pad, { speed: 4, incline: 0 });
		c.setTarget({ speed: 5, incline: 0 });
		const error = await c.tick(1).catch((e: unknown) => e);
		expect(error).toMatchObject({ cause: new Error("disconnected") });
		expect(c.state.speed).toBe(4);
	});
});
