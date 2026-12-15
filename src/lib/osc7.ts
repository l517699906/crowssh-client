export function parseOsc7WorkingDirectory(payload: string): string | null {
  if (!payload || !payload.startsWith("file://")) return null;
  const withoutScheme = payload.slice("file://".length);
  const slashIndex = withoutScheme.indexOf("/");
  if (slashIndex < 0) return null;
  const rawPath = withoutScheme.slice(slashIndex);
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (
    decoded.length === 0 ||
    decoded.length > 4096 ||
    !decoded.startsWith("/") ||
    decoded.includes("\0") ||
    decoded.includes("\r") ||
    decoded.includes("\n")
  ) {
    return null;
  }
  return decoded;
}
