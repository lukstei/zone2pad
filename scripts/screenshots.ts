#!/usr/bin/env node

/**
 * Regenerates the README / in-app guide screenshots (public/screenshots/{live,history}.png).
 * Reproducible: the app's only sources of variation are Date.now, timers, Math.random and
 * crypto.randomUUID; Playwright's fake clock plus seeded replacements pin all of them.
 * Both views are seeded into isolated browser contexts so history and live never mutate each other.
 *
 * Usage: pnpm screenshots   (once before: pnpm exec playwright install chromium)
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const ROOT = resolve(import.meta.dirname, "..");
const DIST = join(ROOT, "dist/client");
const OUT = join(ROOT, "public/screenshots");
const PORT = 4317;
const NOW = new Date("2026-11-30T07:30:00+01:00").getTime();
const DAY_MS = 86_400_000;
const CALIBRATION = { zoneThresholds: { z1z2: 115, z2z3: 125 }, restingHr: 60 };

/** Small seeded PRNG; the same function is injected into the page as Math.random. */
function mulberry32(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const DURATION_SEC = 2700;
const WARMUP_SEC = 300;
const RAMP_SEC = 180;
const LIVE_ELAPSED_SEC = 22 * 60;

/** One 45-minute workout's samples up to `untilSec`: warm-up at 4 km/h, ramp to `cruise`, then a slight late slowdown. */
function workoutSamples(
	rng: () => number,
	cruise: number,
	drift: number,
	untilSec: number,
) {
	const noise = (amp: number) => (rng() * 2 - 1) * amp;
	const samples = [];
	for (let t = 0; t <= untilSec; t += 10) {
		const sinceWarmup = t - WARMUP_SEC;
		const progress = sinceWarmup / (DURATION_SEC - WARMUP_SEC);
		const speed =
			sinceWarmup < 0
				? 4
				: sinceWarmup < RAMP_SEC
					? 4 + (cruise - 4) * (sinceWarmup / RAMP_SEC)
					: cruise * (1 - drift * Math.max(0, progress - 0.3)) + noise(0.05);
		const hr =
			sinceWarmup < 0
				? 92 + (t / WARMUP_SEC) * 24 + noise(1.5)
				: 120 + noise(2.5);
		samples.push({
			t,
			hr: Math.round(hr),
			speed: Math.round(speed * 10) / 10,
			incline: 0,
		});
	}
	return samples;
}

const WORKOUT = {
	durationSec: DURATION_SEC,
	startSpeed: 4,
	incline: 0,
	warmupSec: WARMUP_SEC,
};

/** Ten workouts over five weeks: same heart rate, steadily faster after the warm-up. */
function seedHistory() {
	const rng = mulberry32(7);
	return Array.from({ length: 10 }, (_, i) => {
		const startedAt = NOW - Math.round((10 - i) * 3.5) * DAY_MS;
		return {
			workout: { id: `seed-${i}`, ...WORKOUT },
			calibration: CALIBRATION,
			startedAt,
			endedAt: startedAt + DURATION_SEC * 1000,
			samples: workoutSamples(
				rng,
				4.2 + i * 0.065 + (rng() * 2 - 1) * 0.04,
				0.06 - i * 0.004,
				DURATION_SEC,
			),
		};
	});
}

/**
 * A curated workout 22 minutes in, decoupled from live mock simulation so screenshot output
 * does not depend on mock device physics or timers.
 */
function seedLive(): Record<string, string> {
	const samples = workoutSamples(mulberry32(11), 4.85, 0.02, LIVE_ELAPSED_SEC);
	const last = samples[samples.length - 1];
	if (!last) throw new Error("live workout has no samples");
	return {
		"walkingpad.padMode": JSON.stringify("mock"),
		"walkingpad.hrmMode": JSON.stringify("mock"),
		"walkingpad.activeSession": JSON.stringify({
			status: "running",
			workout: { id: "5c2e0000-live", ...WORKOUT },
			calibration: CALIBRATION,
			startedAt: NOW - LIVE_ELAPSED_SEC * 1000,
			samples,
			target: { speed: last.speed, incline: 0 },
		}),
		"walkingpad.mock.pad": JSON.stringify({
			running: true,
			speed: last.speed,
			incline: 0,
			targetSpeed: last.speed,
			targetIncline: 0,
			lastMs: NOW,
		}),
		"walkingpad.mock.hrm": JSON.stringify({
			baseHr: 120,
			drift: 0,
			lastMs: NOW,
		}),
	};
}

/** Serves the built SPA: existing files as-is, every other path gets index.html. */
function serveDist() {
	const types: Record<string, string> = {
		".html": "text/html",
		".js": "text/javascript",
		".css": "text/css",
		".svg": "image/svg+xml",
		".png": "image/png",
		".woff2": "font/woff2",
		".woff": "font/woff",
	};
	const server = createServer((req, res) => {
		const path = join(DIST, new URL(req.url ?? "/", "http://x").pathname);
		const file =
			existsSync(path) && statSync(path).isFile()
				? path
				: join(DIST, "index.html");
		res.setHeader(
			"content-type",
			types[extname(file)] ?? "application/octet-stream",
		);
		res.end(readFileSync(file));
	});
	return new Promise<typeof server>((done) =>
		server.listen(PORT, () => done(server)),
	);
}

if (
	spawnSync("pnpm", ["run", "build"], { cwd: ROOT, stdio: "inherit" })
		.status !== 0
) {
	throw new Error("build failed");
}
mkdirSync(OUT, { recursive: true });
const server = await serveDist();
const browser = await chromium.launch();
async function capture(
	route: string,
	storage: Record<string, string>,
	waitForText: string,
	file: string,
) {
	const context = await browser.newContext({
		viewport: { width: 1440, height: 1000 },
		deviceScaleFactor: 2,
		locale: "en-US",
		timezoneId: "Europe/Vienna",
		colorScheme: "dark",
	});
	try {
		await context.addInitScript(
			({ entries, seed }) => {
				let a = seed;
				Math.random = () => {
					a = (a + 0x6d2b79f5) | 0;
					let t = Math.imul(a ^ (a >>> 15), 1 | a);
					t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
					return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
				};
				let n = 0;
				crypto.randomUUID = () =>
					`5c2e0000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
				if (localStorage.length === 0) {
					for (const [key, value] of Object.entries(entries)) {
						localStorage.setItem(key, value);
					}
				}
			},
			{ entries: storage, seed: 42 },
		);
		await context.clock.install({ time: NOW });
		await context.clock.pauseAt(NOW);
		const page = await context.newPage();
		await page.goto(`http://localhost:${PORT}${route}`);
		await page.getByText(waitForText).waitFor();
		// flush layout/charts without crossing the 1 s mock/runner tick boundary
		await page.clock.runFor(200);
		await frame(await page.screenshot(), route, file);
	} finally {
		await context.close();
	}
}

/** Wraps a 1440×1000 app screenshot in a dark browser window with a drop shadow on a transparent background. */
async function frame(shot: Buffer, route: string, file: string) {
	const page = await browser.newPage({
		viewport: { width: 1600, height: 1200 },
		deviceScaleFactor: 2,
	});
	try {
		await page.setContent(`<!doctype html>
<style>
	body { margin: 0; font: 13px -apple-system, system-ui, sans-serif; }
	.stage { display: inline-block; padding: 64px; }
	.window { border-radius: 12px; overflow: hidden; background: #202024;
		box-shadow: 0 0 0 1px rgb(255 255 255 / 0.1), 0 24px 48px rgb(0 0 0 / 0.45); }
	.bar { height: 44px; display: flex; align-items: center; padding: 0 16px;
		background: #2b2b30; border-bottom: 1px solid #111; }
	.dot { width: 12px; height: 12px; border-radius: 50%; margin-right: 8px; }
	.url { margin: 0 auto; transform: translateX(-30px); width: 520px; height: 28px; border-radius: 8px;
		background: #1a1a1d; color: #b8b8c0; display: flex; align-items: center; justify-content: center; gap: 6px; }
	.url b { color: #f0f0f4; font-weight: 500; }
	img { display: block; width: 1440px; height: 1000px; }
</style>
<div class="stage"><div class="window">
	<div class="bar">
		<span class="dot" style="background:#ff5f57"></span>
		<span class="dot" style="background:#febc2e"></span>
		<span class="dot" style="background:#28c840"></span>
		<span class="url"><svg width="10" height="12" viewBox="0 0 10 12" fill="#b8b8c0"><path d="M2 5V3.5a3 3 0 0 1 6 0V5h.5A1.5 1.5 0 0 1 10 6.5v4A1.5 1.5 0 0 1 8.5 12h-7A1.5 1.5 0 0 1 0 10.5v-4A1.5 1.5 0 0 1 1.5 5zm1.5 0h3V3.5a1.5 1.5 0 0 0-3 0z"/></svg><span><b>lukstei.github.io</b>/zone2pad${route}</span></span>
	</div>
	<img src="data:image/png;base64,${shot.toString("base64")}">
</div></div>`);
		await page.locator(".stage").screenshot({
			path: join(OUT, file),
			omitBackground: true,
		});
	} finally {
		await page.close();
	}
}

try {
	const settings = JSON.stringify({ status: "configured", ...CALIBRATION });
	await capture(
		"/history",
		{
			"walkingpad.settings": settings,
			"walkingpad.history": JSON.stringify(seedHistory()),
		},
		"Finished workouts",
		"history.png",
	);
	await capture(
		"/live",
		{
			"walkingpad.settings": settings,
			...seedLive(),
		},
		"Running",
		"live.png",
	);
	console.log(`✓ Screenshots written to ${OUT}`);
} finally {
	await browser.close();
	server.close();
}
