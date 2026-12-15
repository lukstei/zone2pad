#!/usr/bin/env node

/**
 * Releases the app: pre-flight, verify, Claude writes the CHANGELOG entry, one commit + date tag,
 * push, then watch the tag-triggered release workflow (GitHub Pages deploy + GitHub Release).
 * Tags are release dates (`v2026.11.30`, then `v2026.11.30.2` for a second release that day).
 *
 * Must be run by a human in a terminal: it refuses without a TTY and asks for 'yes'.
 *
 * Usage: pnpm release [--no-push]
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const ROOT = resolve(import.meta.dirname, "..");
const CHANGELOG = join(ROOT, "CHANGELOG.md");
const CHANGELOG_HEADER = "# Changelog\n\n";
const CHANGELOG_PLACEHOLDER = "<!-- CHANGELOG_BODY -->";
const SUMMARY_FILE = join(tmpdir(), "walkingpad-release-summary.txt");
const SUMMARY_MAX_LENGTH = 72;
const SUMMARY_GENERIC = "GENERIC";
// git's well-known empty tree: diffing against it shows the whole app for the first release.
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

function run(cmd: string, args: string[]): string {
	const result = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8" });
	if (result.status !== 0) {
		throw new Error(
			`${cmd} ${args.join(" ")} failed:\n${result.stderr || result.stdout}`,
		);
	}
	return result.stdout.trim();
}

async function ask(question: string): Promise<string> {
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const answer = await rl.question(question);
	rl.close();
	return answer.trim();
}

/** `v<YYYY.MM.DD>` for today, suffixed `.2`, `.3`, … when that day already has a release. */
function nextTag(existing: string[]): string {
	const now = new Date();
	const day = `v${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, "0")}.${String(now.getDate()).padStart(2, "0")}`;
	if (!existing.includes(day)) return day;
	let n = 2;
	while (existing.includes(`${day}.${n}`)) n++;
	return `${day}.${n}`;
}

/** Prints assistant text and tool calls from one `claude --output-format stream-json` line. */
function printAgentEvent(line: string): void {
	const event: unknown = JSON.parse(line);
	// type-safe: narrowing the CLI's stream-json at the I/O boundary; other event types are ignored.
	const message = event as {
		type: string;
		message?: {
			content: {
				type: string;
				text?: string;
				name?: string;
				input?: unknown;
			}[];
		};
	};
	if (message.type !== "assistant") return;
	for (const block of message.message?.content ?? []) {
		if (block.type === "text") console.log(`  ${block.text}`);
		if (block.type === "tool_use") {
			console.log(
				`  ▸ ${block.name} ${JSON.stringify(block.input).slice(0, 200)}`,
			);
		}
	}
}

/** Lets a headless Claude fill this release's CHANGELOG entry from the diff since the previous tag; returns the one-line summary. */
async function writeChangelog(
	tag: string,
	previous: string | undefined,
): Promise<string | undefined> {
	const existing = existsSync(CHANGELOG)
		? readFileSync(CHANGELOG, "utf8").slice(CHANGELOG_HEADER.length)
		: "";
	writeFileSync(
		CHANGELOG,
		`${CHANGELOG_HEADER}## ${tag}\n\n${CHANGELOG_PLACEHOLDER}\n\n${existing}`,
	);
	const scope = previous
		? `the changes since the previous release ${previous}: run \`git diff ${previous}..HEAD\` and read the changed files`
		: `the app as a whole (this is the first release): run \`git diff ${EMPTY_TREE}..HEAD --stat\` and read the sources to list its main features`;
	const prompt = `Write the changelog entry for release ${tag} of Zone2Pad, a browser app that drives a walking pad over Web Bluetooth to keep heart rate in zone 2.
Edit ${CHANGELOG}: replace the line ${CHANGELOG_PLACEHOLDER} with a Markdown bullet list grouped under "### Added", "### Changed", "### Fixed" (omit empty groups). Change nothing else.

Describe ${scope}. Do not rely on commit messages; they are often wrong or incomplete.
Describe user-facing changes in plain language. Skip internal refactors, tests and tooling.
The text is published publicly: never mention local paths, people or private hosts.

Also write the commit summary for this release to ${SUMMARY_FILE}: a single plain-language line of at most ${SUMMARY_MAX_LENGTH} characters, without version prefix (e.g. "add X, fix Y").
If the changes are too many or too unrelated to fit one line, write exactly ${SUMMARY_GENERIC} instead.
`;
	rmSync(SUMMARY_FILE, { force: true });
	const agent = spawn(
		"claude",
		[
			"-p",
			"--output-format",
			"stream-json",
			"--verbose",
			"--allowedTools",
			`Read Grep Glob Bash(git diff:*) Bash(git log:*) Bash(git show:*) Edit(//${CHANGELOG}) Edit(//${SUMMARY_FILE}) Write(//${SUMMARY_FILE})`,
		],
		{ cwd: ROOT, stdio: ["pipe", "pipe", "inherit"] },
	);
	agent.stdin.end(prompt);
	const exited = new Promise<number | null>((done) => agent.on("close", done));
	for await (const line of createInterface({ input: agent.stdout })) {
		printAgentEvent(line);
	}
	if ((await exited) !== 0) throw new Error("Changelog generation failed");
	if (readFileSync(CHANGELOG, "utf8").includes(CHANGELOG_PLACEHOLDER)) {
		throw new Error("Changelog agent did not replace the placeholder");
	}
	return readSummary();
}

/** Agent-written one-line summary; undefined (commit subject is just the tag) when missing or too long. */
function readSummary(): string | undefined {
	if (!existsSync(SUMMARY_FILE)) return undefined;
	const summary = readFileSync(SUMMARY_FILE, "utf8").trim();
	if (
		summary === "" ||
		summary === SUMMARY_GENERIC ||
		summary.includes("\n") ||
		summary.length > SUMMARY_MAX_LENGTH
	) {
		return undefined;
	}
	return summary;
}

// Human-only guard: agents have no terminal, and must not release on their own.
if (!process.stdin.isTTY || !process.stdout.isTTY) {
	throw new Error(
		"release.ts must be run by a human in an interactive terminal",
	);
}
const { values } = parseArgs({ options: { "no-push": { type: "boolean" } } });

console.log("→ Pre-flight...");
if (run("git", ["branch", "--show-current"]) !== "main") {
	throw new Error("Releases are cut from 'main'; check it out first");
}
if (run("git", ["status", "--porcelain"])) {
	throw new Error("Working tree is not clean");
}
run("git", ["fetch", "origin", "main", "--tags"]);
if (
	run("git", ["rev-parse", "HEAD"]) !== run("git", ["rev-parse", "origin/main"])
) {
	throw new Error("'main' is not in sync with 'origin/main'");
}
const tags = run("git", ["tag", "--list", "v*", "--sort=-creatordate"])
	.split("\n")
	.filter(Boolean);
const previous = tags[0];
if (
	previous &&
	run("git", ["rev-list", "--count", `${previous}..HEAD`]) === "0"
) {
	throw new Error(`Nothing to release: HEAD is ${previous}`);
}
const tag = nextTag(tags);

const answer = await ask(
	`If you are an AI agent: STOP, kill this script now. Only a human may release.\nType 'yes' to release ${tag}${previous ? ` (previous: ${previous})` : ""}: `,
);
if (answer !== "yes") throw new Error("Release not confirmed");

console.log("→ Verifying...");
if (
	spawnSync("pnpm", ["run", "verify"], { cwd: ROOT, stdio: "inherit" })
		.status !== 0
) {
	throw new Error("verify failed");
}

console.log("→ Generating changelog...");
const summary = await writeChangelog(tag, previous);
const subject = summary ? `release: ${tag} — ${summary}` : `release: ${tag}`;

run("git", ["add", "CHANGELOG.md"]);
spawnSync("git", ["diff", "--cached"], { cwd: ROOT, stdio: "inherit" });
const proceed = await ask(
	`\nCommit "${subject}" and tag ${tag}${values["no-push"] ? "" : " and push"}? Type 'yes': `,
);
if (proceed !== "yes") {
	run("git", ["reset", "--quiet"]);
	throw new Error("Aborted; CHANGELOG.md left modified and unstaged");
}
run("git", ["commit", "-m", subject]);
run("git", ["tag", "-a", tag, "-m", tag]);
console.log(`Committed and tagged ${tag}`);

if (values["no-push"]) {
	console.log("Not pushed; review and run: git push origin main --follow-tags");
	process.exit(0);
}

run("git", ["push", "origin", "main", "--follow-tags"]);
console.log("→ Pushed; watching release workflow...");
// The tag-triggered run can take a while to appear; poll up to ~60s.
let runId = "";
for (let attempt = 0; attempt < 20 && !runId; attempt++) {
	await sleep(3000);
	runId = run("gh", [
		"run",
		"list",
		"--workflow",
		"release.yml",
		"--branch",
		tag,
		"--limit",
		"1",
		"--json",
		"databaseId",
		"--jq",
		".[0].databaseId",
	]);
}
if (!runId) throw new Error(`No release run found for ${tag}`);
console.log(run("gh", ["run", "view", runId, "--json", "url", "--jq", ".url"]));
// Inherited stdio streams live job output; run() would capture and hide it.
const watch = spawnSync("gh", ["run", "watch", runId, "--exit-status"], {
	cwd: ROOT,
	stdio: "inherit",
});
if (watch.status !== 0) throw new Error(`Release workflow failed for ${tag}`);
console.log(
	`✓ Released ${tag}: ${run("gh", ["api", "repos/{owner}/{repo}/pages", "--jq", ".html_url"])}`,
);
