/** Google Chrome or plain Chromium; other Chromium-based browsers (Edge, Brave, Opera…) add their own brand. */
export function isChromeOrChromium(
	brands: readonly { brand: string }[] | undefined,
): boolean {
	if (brands === undefined) return false;
	// edge case: browsers add random "Not A Brand" GREASE entries that carry no meaning
	const real = brands
		.map((b) => b.brand)
		.filter((b) => !/not.a.brand/i.test(b));
	return (
		real.includes("Google Chrome") ||
		// edge case: headless Chrome (screenshot script) reports this instead of "Google Chrome"
		real.includes("HeadlessChrome") ||
		(real.length === 1 && real[0] === "Chromium")
	);
}
