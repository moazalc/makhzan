import { cn } from "@/lib/utils";

// A single shimmering placeholder block. Compose these to mirror the shape of
// whatever is loading so the layout doesn't jump when real content arrives.
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-muted", className)}
      {...props}
    />
  );
}

export { Skeleton };
