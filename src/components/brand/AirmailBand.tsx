/**
 * The airmail band: a full-width chevron strip under a session header.
 *
 * It is a status device, not ornament. Coloured while a session is open and
 * connected ("in transit"), greyed when the session is over, solid red while
 * the connection is lost. The state is also given in text for assistive tech.
 */
export function AirmailBand({
  state,
  label,
  className,
}: {
  state: "live" | "idle" | "error";
  /** Omit when the same state is already written out nearby; the band is then hidden from assistive tech. */
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={className ? `airmail-band shrink-0 ${className}` : "airmail-band shrink-0"}
      data-state={state === "live" ? undefined : state}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}
