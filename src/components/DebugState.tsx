import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";

export function DebugSection({
	title,
	children,
}: {
	title: string;
	children: ReactNode;
}) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{title}</CardTitle>
			</CardHeader>
			<CardContent className="space-y-2 font-mono text-xs leading-relaxed">
				{children}
			</CardContent>
		</Card>
	);
}

export function DebugJson({ value }: { value: unknown }) {
	return (
		<pre className="max-h-64 overflow-auto bg-secondary/50 p-3 font-mono text-xs leading-relaxed text-muted-foreground">
			{JSON.stringify(value, null, 2)}
		</pre>
	);
}
