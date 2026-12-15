import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { AuthArg } from "../types";

export type NativeSshConnectOutcome =
  | { status: "connected"; connectRttMs: number }
  | { status: "hostKeyChallenge"; fingerprint: string; algorithm: string; changed: boolean }
  | { status: "credentialsUnavailable" };

export interface NativeSshConnectParams {
  sessionId: string;
  connectionId: string;
  host: string;
  port: number;
  username: string;
  auth?: AuthArg;
  expectedFingerprint?: string;
  cols: number;
  rows: number;
  connectionTimeout: number;
  keepaliveInterval: number;
  compression: boolean;
  startupCommand?: string;
  onOutput: (chunk: Uint8Array) => void;
  onClosed: () => void;
}

export function isNativeSshSupported(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function toUint8Array(chunk: Uint8Array | ArrayBuffer | number[]): Uint8Array {
  if (chunk instanceof Uint8Array) return chunk;
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
  return new Uint8Array(chunk);
}

export async function nativeSshConnect(params: NativeSshConnectParams): Promise<{
  outcome: NativeSshConnectOutcome;
  unlistenClosed: UnlistenFn;
}> {
  const outputChannel = new Channel<Uint8Array | ArrayBuffer | number[]>();
  outputChannel.onmessage = (chunk) => {
    params.onOutput(toUint8Array(chunk));
  };

  const unlistenClosed = await listen<void>(`ssh://closed/${params.sessionId}`, () => {
    params.onClosed();
  });

  try {
    const outcome = await invoke<NativeSshConnectOutcome>("ssh_connect", {
      sessionId: params.sessionId,
      connectionId: params.connectionId,
      host: params.host,
      port: params.port,
      username: params.username,
      auth: params.auth ?? null,
      expectedFingerprint: params.expectedFingerprint ?? null,
      cols: params.cols,
      rows: params.rows,
      connectionTimeout: Math.max(1, params.connectionTimeout),
      keepaliveInterval: Math.max(0, params.keepaliveInterval),
      compression: params.compression,
      startupCommand: params.startupCommand ?? null,
      onOutput: outputChannel,
    });
    if (outcome.status !== "connected") {
      unlistenClosed();
    }
    return { outcome, unlistenClosed };
  } catch (error) {
    unlistenClosed();
    throw error;
  }
}

export function nativeSshSendInput(sessionId: string, data: string): Promise<void> {
  return invoke<void>("ssh_send_input", { sessionId, data });
}

export function nativeSshResize(sessionId: string, cols: number, rows: number): Promise<void> {
  return invoke<void>("ssh_resize", { sessionId, cols, rows });
}

export function nativeSshDisconnect(sessionId: string): Promise<void> {
  return invoke<void>("ssh_disconnect", { sessionId });
}
