import paths from "./gu.json";

/** Gu's portrait, also used by the PWA and the two kiosk headers. */
export function Mark({ size = 24, className, title }: {
  size?: number | string;
  className?: string;
  title?: string;
}) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={className}
      role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}
      stroke="#151932" strokeWidth="1.65" strokeLinejoin="round">
      {paths.map(([fill, d]) => <path key={d} d={d} fill={fill} />)}
    </svg>
  );
}
