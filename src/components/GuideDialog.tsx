import { BookOpen } from "lucide-react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import { extractGuide } from "#/lib/guide";
import readme from "../../README.md?raw";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "./ui/dialog";

const GUIDE = extractGuide(readme);

/** README image paths point into public/, which the app serves from its base URL. */
function urlTransform(url: string): string {
	return url.startsWith("public/")
		? `${import.meta.env.BASE_URL}${url.slice("public/".length)}`
		: defaultUrlTransform(url);
}

export function GuideDialog() {
	return (
		<Dialog>
			<DialogTrigger className="status-mono inline-flex items-center gap-2 px-3 py-[7px] text-muted-foreground transition-colors hover:text-foreground">
				<BookOpen className="size-4" /> Guide
			</DialogTrigger>
			<DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>Guide</DialogTitle>
				</DialogHeader>
				<DialogDescription className="sr-only">
					How to use Zone2Pad
				</DialogDescription>
				<div className="prose prose-invert prose-sm max-w-none prose-img:border prose-img:border-border">
					<Markdown urlTransform={urlTransform}>{GUIDE}</Markdown>
				</div>
			</DialogContent>
		</Dialog>
	);
}
