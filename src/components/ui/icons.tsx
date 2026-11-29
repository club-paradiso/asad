/**
 * The product's small icon set: one stroke weight, square caps, drawn on a
 * 20px grid. Used wherever a glyph (✓, ×, ▸) used to stand in for an icon.
 */
type IconProps = { className?: string; size?: number | string };

const base = (size: number | string) => ({
  width: size,
  height: size,
  viewBox: "0 0 20 20",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "square" as const,
  strokeLinejoin: "miter" as const,
  "aria-hidden": true,
});

export function CheckIcon({ className, size = "1em" }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="m4.5 10.5 3.5 3.5 7.5-8" />
    </svg>
  );
}

export function CloseIcon({ className, size = "1em" }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="m5 5 10 10M15 5 5 15" />
    </svg>
  );
}

export function MicIcon({ className, size = "1em" }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="7.5" y="3" width="5" height="9" rx="2.5" />
      <path d="M4.5 10a5.5 5.5 0 0 0 11 0M10 15.5V17.5" />
    </svg>
  );
}

export function ChevronIcon({ className, size = "1em", open = false }: IconProps & { open?: boolean }) {
  return (
    <svg {...base(size)} className={className} style={{ transform: open ? "rotate(90deg)" : undefined, transition: "transform 160ms ease-out" }}>
      <path d="m8 5 5 5-5 5" />
    </svg>
  );
}
