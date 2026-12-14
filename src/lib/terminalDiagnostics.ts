const STORAGE_KEY = "crowssh:terminal-diagnostics:v1";
const MAX_EVENTS = 200;
const MAX_DETAIL_LENGTH = 200;
const FLUSH_DELAY_MS = 400;

export interface TerminalDiagnosticEvent {
  timestamp: string;
  event: string;
  frontendSessionId: string;
  backendSessionId?: string;
  details?: Record<string, string | number | boolean>;
}

let memoryEvents: TerminalDiagnosticEvent[] | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function ensureLoaded(): TerminalDiagnosticEvent[] {
  if (memoryEvents !== null) return memoryEvents;
  if (typeof localStorage === "undefined") {
    memoryEvents = [];
    return memoryEvents;
  }
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const parsed = stored ? JSON.parse(stored) : [];
    memoryEvents = Array.isArray(parsed) ? parsed.slice(-MAX_EVENTS) : [];
  } catch {
    memoryEvents = [];
  }
  return memoryEvents;
}

function scheduleFlush() {
  if (typeof localStorage === "undefined" || flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ensureLoaded().slice(-MAX_EVENTS)));
    } catch {
      // 诊断日志不能影响终端主链路。
    }
  }, FLUSH_DELAY_MS);
}

function sanitizeDetails(
  details: Record<string, string | number | boolean | null | undefined> | undefined,
) {
  if (!details) return undefined;
  const sanitized: Record<string, string | number | boolean> = {};
  Object.entries(details).forEach(([key, value]) => {
    if (value === null || value === undefined) return;
    sanitized[key] = typeof value === "string"
      ? value.replace(/[\r\n]/g, " ").slice(0, MAX_DETAIL_LENGTH)
      : value;
  });
  return sanitized;
}

export function recordTerminalDiagnostic(
  event: Omit<TerminalDiagnosticEvent, "timestamp" | "details"> & {
    details?: Record<string, string | number | boolean | null | undefined>;
  },
) {
  if (typeof localStorage === "undefined") return;
  try {
    const events = ensureLoaded();
    events.push({
      ...event,
      timestamp: new Date().toISOString(),
      details: sanitizeDetails(event.details),
    });
    if (events.length > MAX_EVENTS) {
      events.splice(0, events.length - MAX_EVENTS);
    }
    scheduleFlush();
  } catch {
    // 诊断日志不能影响终端主链路。
  }
}

export function getTerminalDiagnostics(): TerminalDiagnosticEvent[] {
  return [...ensureLoaded()];
}
