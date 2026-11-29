import { cn } from "@/lib/cn";
import { BRAND } from "@/lib/brand";
import { Mark } from "./Mark";

/**
 * The wordmark: the mark beside "ASAD." set in the heaviest cut.
 *
 * `compact` is for working headers. `full` adds the Korean origin of the name
 * on a second line, for the launcher and anywhere the product introduces
 * itself.
 */
export function Wordmark({
  variant = "full",
  className,
}: {
  variant?: "full" | "compact";
  className?: string;
}) {
  if (variant === "compact") {
    return (
      <span className={cn("inline-flex items-center gap-2", className)} title={BRAND.name}>
        <Mark size={22} />
        <span className="brand-wordmark whitespace-nowrap text-[1.0625rem]">{BRAND.wordmark}</span>
      </span>
    );
  }

  return (
    <span className={cn("inline-flex items-center gap-3", className)} role="img" aria-label={`${BRAND.shortName} (${BRAND.name})`}>
      <Mark size="1.6em" className="shrink-0" />
      <span aria-hidden className="flex flex-col gap-1">
        <span className="brand-wordmark">{BRAND.wordmark}</span>
        <span className="text-[0.42em] font-medium tracking-[-0.01em] text-[var(--fg-dim)]">{BRAND.secondaryMark}</span>
      </span>
    </span>
  );
}
