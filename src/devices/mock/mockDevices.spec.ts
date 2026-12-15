import { describe, expect, it } from "vitest";
import { memoryStorage } from "../../testing/memoryStorage";
import { MockHrm } from "./mockHrm";
import { MockWalkingPad } from "./mockWalkingPad";

const setup = (tau: number, rng: () => number = () => 0.5) => {
	let now = 0;
	const clock = () => now;
	const storage = memoryStorage();
	const pad = new MockWalkingPad(clock, storage, "pad");
	const hrm = new MockHrm(pad, tau, clock, rng, storage, "hrm");
	const advance = (sec: number) => {
		for (let i = 0; i < sec; i++) {
			now += 1000;
			pad.update();
			hrm.update();
		}
	};
	/** a page reload: new devices over the same storage and clock */
	const reload = () => {
		const reloadedPad = new MockWalkingPad(clock, storage, "pad");
		return {
			pad: reloadedPad,
			hrm: new MockHrm(reloadedPad, tau, clock, rng, storage, "hrm"),
		};
	};
	const skip = (sec: number) => {
		now += sec * 1000;
	};
	return { pad, hrm, advance, reload, skip, storage };
};

const hrOf = (hrm: MockHrm) => {
	const { reading } = hrm.state;
	if (reading.status !== "ok") throw new Error("expected ok reading");
	return reading.hr;
};

describe("MockWalkingPad", () => {
	it("ramps with its own physical limit and respects built-in max", async () => {
		const { pad, advance } = setup(30);
		await pad.start();
		await pad.setTargetSpeed(10);
		advance(2);
		expect(pad.state.belt).toEqual({ status: "running", speed: 1 });
		advance(30);
		expect(pad.state.belt).toEqual({ status: "running", speed: 6 });
	});

	it("rejects commands when disconnected", async () => {
		const { pad } = setup(30);
		await pad.disconnect();
		await expect(pad.start()).rejects.toThrow("disconnected");
		expect(pad.state.connection).toEqual({ status: "disconnected" });
	});
});

describe("MockHrm", () => {
	it("lags speed with the configured time constant", async () => {
		const { pad, hrm, advance } = setup(40);
		await pad.start();
		await pad.setTargetSpeed(4);
		advance(8);
		const steady = 70 + 12 * 4;
		const early = hrOf(hrm);
		expect(early).toBeLessThan(steady - 20);
		advance(40);
		// after ~1 tau beyond the pad ramp HR covers ~63% of the gap
		expect(hrOf(hrm)).toBeGreaterThan(early);
		advance(400);
		// ~450 s of walking adds ~1.5 bpm of drift on top of the steady state
		expect(hrOf(hrm)).toBeGreaterThan(steady);
		expect(hrOf(hrm)).toBeLessThan(steady + 2);
	});

	it("drifts up ~2 bpm per 10 min at constant speed and not while stopped", async () => {
		const { pad, hrm, advance } = setup(40);
		advance(100);
		expect(hrOf(hrm)).toBe(70);
		await pad.start();
		await pad.setTargetSpeed(4);
		advance(600);
		const before = hrOf(hrm);
		advance(600);
		expect(hrOf(hrm) - before).toBeCloseTo(2, 1);
	});

	it("adds bounded noise from the rng", () => {
		const high = setup(40, () => 1).hrm;
		const low = setup(40, () => 0).hrm;
		high.update();
		low.update();
		expect(hrOf(high)).toBe(75);
		expect(hrOf(low)).toBe(65);
	});

	it("caps cardiac drift across multi-day gaps and recovers while stopped", async () => {
		const { pad, hrm, advance, skip } = setup(40);
		await pad.start();
		await pad.setTargetSpeed(4);
		advance(20);
		skip(5 * 86_400);
		pad.update();
		hrm.update();
		expect(hrOf(hrm)).toBeLessThanOrEqual(70 + 12 * 4 + 15);

		await pad.stop();
		advance(600);
		expect(hrOf(hrm)).toBeCloseTo(70, 0);

		const corrupted = memoryStorage({
			hrm: JSON.stringify({ baseHr: 120, drift: 1500, lastMs: 0 }),
		});
		const clamped = new MockHrm(
			pad,
			40,
			() => 0,
			() => 0.5,
			corrupted,
			"hrm",
		);
		expect(hrOf(clamped)).toBe(135);
	});

	it("reports lost during dropout and recovers", async () => {
		const { hrm } = setup(40);
		const seen: Array<typeof hrm.state> = [];
		hrm.subscribe((s) => seen.push(s));

		hrm.setDropout(true);
		expect(hrm.state.reading).toEqual({ status: "lost" });
		hrm.setDropout(false);
		expect(hrm.state.reading.status).toBe("ok");

		await hrm.disconnect();
		expect(hrm.state).toEqual({
			connection: { status: "disconnected" },
			reading: { status: "lost" },
		});
		await hrm.connect();
		expect(hrm.state.connection).toEqual({ status: "connected" });

		expect(seen.map((s) => [s.connection.status, s.reading.status])).toEqual([
			["connected", "lost"],
			["connected", "ok"],
			["disconnected", "lost"],
			["connected", "ok"],
		]);
	});
});

describe("mock persistence", () => {
	it("a reloaded pad continues from the stored speed and catches up the time spent closed", async () => {
		const { pad, advance, reload, skip } = setup(40);
		await pad.start();
		await pad.setTargetSpeed(4);
		advance(4);
		expect(pad.state.belt).toEqual({ status: "running", speed: 2 });
		const restored = reload().pad;
		expect(restored.state.belt).toEqual({ status: "running", speed: 2 });
		skip(3);
		restored.update();
		expect(restored.state.belt).toEqual({ status: "running", speed: 3.5 });
		skip(30);
		restored.update();
		expect(restored.state.belt).toEqual({ status: "running", speed: 4 });
	});

	it("a reloaded HRM continues exactly like one that never closed", async () => {
		const { pad, hrm, advance, reload, skip } = setup(40);
		await pad.start();
		await pad.setTargetSpeed(4);
		advance(120);
		const restored = reload();
		skip(30);
		pad.update();
		hrm.update();
		restored.pad.update();
		restored.hrm.update();
		expect(restored.hrm.state).toEqual(hrm.state);
		expect(hrOf(restored.hrm)).toBeGreaterThan(100);
	});

	it("rejects an invalid snapshot", () => {
		const storage = memoryStorage({ pad: '{"running":1}', hrm: "{}" });
		expect(() => new MockWalkingPad(() => 0, storage, "pad")).toThrow(
			"invalid",
		);
		const pad = new MockWalkingPad(() => 0, memoryStorage(), "pad");
		expect(
			() =>
				new MockHrm(
					pad,
					40,
					() => 0,
					() => 0.5,
					storage,
					"hrm",
				),
		).toThrow("invalid");
	});
});
