const lastInputAtByConnection = new Map<string, number>();

export function markTerminalInput(connectionId: string, now = Date.now()): void {
  if (!connectionId) return;
  lastInputAtByConnection.set(connectionId, now);
}

export function msSinceTerminalInput(connectionId: string, now = Date.now()): number {
  const last = lastInputAtByConnection.get(connectionId);
  if (last === undefined) return Number.POSITIVE_INFINITY;
  return Math.max(0, now - last);
}

export function clearTerminalInput(connectionId: string): void {
  if (!connectionId) return;
  lastInputAtByConnection.delete(connectionId);
}
