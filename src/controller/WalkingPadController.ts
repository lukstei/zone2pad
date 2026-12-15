import type { WalkingPad } from "../devices/types";
import { MAX_INCLINE_ACCEL, MAX_SPEED_ACCEL } from "../domain/constants";
import type { Target } from "../domain/types";

type ControllerState = {
	speed: number;
	incline: number;
	targetSpeed: number;
	targetIncline: number;
};

const moveToward = (value: number, target: number, maxStep: number) =>
	Math.abs(target - value) <= maxStep
		? target
		: value + Math.sign(target - value) * maxStep;

/** The only writer to the pad: ramps commanded values toward the target within comfort limits. */
export class WalkingPadController {
	readonly #pad: WalkingPad;
	#state: ControllerState;

	constructor(pad: WalkingPad, initial: Target) {
		this.#pad = pad;
		this.#state = {
			speed: initial.speed,
			incline: initial.incline,
			targetSpeed: initial.speed,
			targetIncline: initial.incline,
		};
	}

	get state(): Readonly<ControllerState> {
		return this.#state;
	}

	/** The pad enforces its own limits, so the target is not clamped here. */
	setTarget(target: Target): void {
		this.#state = {
			...this.#state,
			targetSpeed: target.speed,
			targetIncline: target.incline,
		};
	}

	/** Takes over a pad that is already moving (e.g. after a page reload): current and target both become `current`. */
	adopt(current: Target): void {
		this.#state = {
			speed: current.speed,
			incline: current.incline,
			targetSpeed: current.speed,
			targetIncline: current.incline,
		};
	}

	async start(): Promise<void> {
		await this.#send("start", () => this.#pad.start());
	}

	async stop(): Promise<void> {
		await this.#send("stop", () => this.#pad.stop());
		this.#state = {
			...this.#state,
			speed: 0,
			targetSpeed: 0,
		};
	}

	/** Moves current values toward the target; state only advances once the pad accepted the command. */
	async tick(dtSec: number): Promise<void> {
		const { speed, incline, targetSpeed, targetIncline } = this.#state;
		const nextSpeed = moveToward(speed, targetSpeed, MAX_SPEED_ACCEL * dtSec);
		const nextIncline = moveToward(
			incline,
			targetIncline,
			MAX_INCLINE_ACCEL * dtSec,
		);
		if (nextSpeed !== speed) {
			await this.#send("set speed", () => this.#pad.setTargetSpeed(nextSpeed));
			this.#state = { ...this.#state, speed: nextSpeed };
		}
		if (nextIncline !== incline) {
			await this.#send("set incline", () =>
				this.#pad.setTargetIncline(nextIncline),
			);
			this.#state = { ...this.#state, incline: nextIncline };
		}
	}

	async #send(what: string, command: () => Promise<void>): Promise<void> {
		try {
			await command();
		} catch (e) {
			throw new Error(`walking pad command failed: ${what}`, { cause: e });
		}
	}
}
