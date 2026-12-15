const START = "<!-- guide:start -->";
const END = "<!-- guide:end -->";

/** The end-user guide is written once, in README.md, between the guide markers. */
export function extractGuide(readme: string): string {
	const start = readme.indexOf(START);
	const end = readme.indexOf(END);
	if (start === -1 || end < start) {
		throw new Error(`README.md must contain ${START} … ${END}`);
	}
	return readme.slice(start + START.length, end).trim();
}
