import { useState } from "react";
import { isChromeOrChromium } from "#/lib/browser";
import { Button } from "./ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "./ui/dialog";

declare global {
	interface Navigator {
		/** Chromium-only User-Agent Client Hints; absent in Firefox and Safari. */
		readonly userAgentData?: { readonly brands: readonly { brand: string }[] };
	}
}

const DISMISSED_KEY = "walkingpad.browserWarningDismissed";

export function BrowserWarning() {
	const [open, setOpen] = useState(
		() =>
			localStorage.getItem(DISMISSED_KEY) === null &&
			!isChromeOrChromium(navigator.userAgentData?.brands),
	);
	function dismiss() {
		localStorage.setItem(DISMISSED_KEY, "1");
		setOpen(false);
	}
	return (
		<Dialog open={open} onOpenChange={(next) => !next && dismiss()}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Use Google Chrome</DialogTitle>
					<DialogDescription>
						Zone2Pad only works in Google Chrome or Chromium on a computer. In
						this browser, connecting the pad or heart-rate sensor and
						auto-saving to a file may fail.
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button variant="outline" onClick={dismiss}>
						Continue anyway
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
