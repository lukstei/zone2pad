import type * as React from "react";
import { cn } from "#/lib/utils";

function Alert({
	className,
	variant = "default",
	...props
}: React.ComponentProps<"div"> & { variant?: "default" | "destructive" }) {
	return (
		<div
			data-slot="alert"
			role="alert"
			className={cn(
				"flex flex-col gap-1 border-t py-3 text-sm",
				variant === "destructive"
					? "border-signal/60 text-signal"
					: "border-border text-foreground",
				className,
			)}
			{...props}
		/>
	);
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="alert-title"
			className={cn("status-mono text-current", className)}
			{...props}
		/>
	);
}

function AlertDescription({
	className,
	...props
}: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="alert-description"
			className={cn("text-muted-foreground", className)}
			{...props}
		/>
	);
}

export { Alert, AlertTitle, AlertDescription };
