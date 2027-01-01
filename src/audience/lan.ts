// Accept an explicit private IPv4 address, never a browser-supplied redirect.
export function lanOrigin(value?: string) {
  if (!value || !/^https?:\/\/\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(value)) return "";
  try {
    const url = new URL(value);
    if (url.origin !== value || url.port === "0") return "";
    const [a, b] = url.hostname.split(".").map(Number);
    return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
      ? url.origin
      : "";
  } catch {
    return "";
  }
}
