/**
 * The mark: an airmail label.
 *
 * A blue tile carrying a white "A" and a red period, the period being the
 * Club Paradiso wordmark habit and airmail red at once. Drawn as paths, not
 * typeset, so it renders identically at 16px in a tab and 512px on a home
 * screen, and so the PWA icons (scripts/generate-icons.mjs) can use the same
 * path data.
 *
 * `mono` collapses it to currentColor for single-ink reproduction.
 */
export const MARK_PATHS = {
  tile: "M0 7a7 7 0 0 1 7-7h18a7 7 0 0 1 7 7v18a7 7 0 0 1-7 7H7a7 7 0 0 1-7-7Z",
  letter: "M8.6 24.4 14.9 7.6h2.2l6.3 16.8M11.1 18.4h9.8",
  periodCx: 26.1,
  periodCy: 23.4,
  periodR: 2.3,
} as const;

export function Mark({
  size = 24,
  mono = false,
  className,
  title,
}: {
  size?: number | string;
  mono?: boolean;
  className?: string;
  title?: string;
}) {
  const tile = mono ? "currentColor" : "var(--brand-airmail)";
  const period = mono ? "var(--bg, #fff)" : "var(--brand-red)";

  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      fill="none"
    >
      <path d={MARK_PATHS.tile} fill={tile} />
      <path
        d={MARK_PATHS.letter}
        stroke={mono ? "var(--bg, #fff)" : "#ffffff"}
        strokeWidth="3.2"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <circle cx={MARK_PATHS.periodCx} cy={MARK_PATHS.periodCy} r={MARK_PATHS.periodR} fill={period} />
    </svg>
  );
}
