import type { PadProfile } from "./types";

const HANDSHAKE_GAP_MS = 100;

export async function sendHandshake(
	profile: PadProfile,
	write: (frame: Uint8Array<ArrayBuffer>) => Promise<void>,
	sleep: (ms: number) => Promise<void>,
): Promise<void> {
	for (const [i, frame] of profile.handshake.entries()) {
		if (i > 0) await sleep(HANDSHAKE_GAP_MS);
		await write(frame);
	}
}
