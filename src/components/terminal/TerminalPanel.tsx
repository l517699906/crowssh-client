import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, PlugZap, RefreshCw, TerminalSquare } from "lucide-react";
import type { ServerConfig, TerminalSession } from "../../types";
import type { useTerminals } from "../../hooks/useTerminals";
import { ErrorBoundary } from "../common/ErrorBoundary";
import { TerminalTabs } from "./TerminalTabs";
import { TerminalView, type TerminalTransportInfo, type TerminalViewHandle } from "./TerminalView";
import "./terminal.css";

interface Props {
  terminals: ReturnType<typeof useTerminals>;
  servers: ServerConfig[];
  panelVisible: boolean;
  showTabs?: boolean;
  onConnectionReady: () => void;
  onHostKeyChallenge: (server: ServerConfig, sessionId: string, challenge: import("../../api/sshConnection").SshHostKeyStatusDTO) => void;
}

export function TerminalPanel({ terminals, servers, panelVisible, showTabs = true, onConnectionReady, onHostKeyChallenge }: Props) {
  const {
    sessions,
    activeId,
    closeSession,
    interruptSessionChat,
    reconnectSession,
    setActive,
    setBackendSessionId,
    setStatus,
  } = terminals;

  // 快照 session -> server：即使配置被删除，已开会话仍保留连接参数
  const snapRef = useRef<Record<string, ServerConfig>>({});
  const viewRefs = useRef(new Map<string, TerminalViewHandle>());
  const reconnectingRef = useRef(new Set<string>());
  const manuallyDisconnectedRef = useRef(new Set<string>());
  const [transportBySession, setTransportBySession] = useState<
    Record<string, TerminalTransportInfo>
  >({});
  const handleTransportChange = useCallback(
    (sessionId: string, info: TerminalTransportInfo) => {
      setTransportBySession((prev) => {
        const cur = prev[sessionId];
        if (cur && cur.transport === info.transport && cur.rttMs === info.rttMs) {
          return prev;
        }
        return { ...prev, [sessionId]: info };
      });
    },
    [],
  );
  useEffect(() => {
    const liveIds = new Set(sessions.map((session) => session.id));
    Object.keys(snapRef.current).forEach((id) => {
      if (!liveIds.has(id)) delete snapRef.current[id];
    });
    manuallyDisconnectedRef.current.forEach((id) => {
      if (!liveIds.has(id)) manuallyDisconnectedRef.current.delete(id);
    });
    setTransportBySession((prev) => {
      const keys = Object.keys(prev);
      if (keys.every((id) => liveIds.has(id))) return prev;
      const next: Record<string, TerminalTransportInfo> = {};
      for (const id of keys) {
        if (liveIds.has(id)) next[id] = prev[id];
      }
      return next;
    });
  }, [sessions]);
  const resolve = (s: TerminalSession): ServerConfig | undefined => {
    const found = servers.find((sv) => sv.id === s.serverId);
    if (found) snapRef.current[s.id] = found;
    return snapRef.current[s.id];
  };

  const activeSession = sessions.find((session) => session.id === activeId);
  const activeServer = activeSession ? resolve(activeSession) : undefined;
  const activeTransport = activeSession ? transportBySession[activeSession.id] : undefined;
  const canReconnect =
    activeSession?.status === "disconnected" || activeSession?.status === "error";
  const sessionCountByServer = new Map<string, number>();
  for (const session of sessions) {
    sessionCountByServer.set(
      session.serverId,
      (sessionCountByServer.get(session.serverId) ?? 0) + 1,
    );
  }
  const isOnlySessionForServer = (session: TerminalSession) =>
    sessionCountByServer.get(session.serverId) === 1;

  const handleReconnect = async (sessionId: string) => {
    manuallyDisconnectedRef.current.delete(sessionId);
    const reconnectingSession = sessions.find((session) => session.id === sessionId);
    if (!reconnectingSession) return;
    if (reconnectingRef.current.has(sessionId)) return;
    reconnectingRef.current.add(sessionId);
    interruptSessionChat(sessionId);
    try {
      await viewRefs.current
        .get(sessionId)
        ?.disconnect(isOnlySessionForServer(reconnectingSession));
    } catch {
      // 即使旧 Shell 清理失败，也允许当前标签继续重新建立终端会话。
    }
    reconnectSession(sessionId);
    reconnectingRef.current.delete(sessionId);
  };

  const handleDisconnect = async (session: TerminalSession) => {
    manuallyDisconnectedRef.current.add(session.id);
    interruptSessionChat(session.id);
    await viewRefs.current
      .get(session.id)
      ?.disconnect(isOnlySessionForServer(session));
  };

  return (
    <>
      {showTabs && sessions.length > 0 && (
        <TerminalTabs
          sessions={sessions}
          activeId={activeId}
          onSelect={setActive}
          onClose={closeSession}
        />
      )}

      {activeSession && activeServer && (
        <div className="terminal-toolbar">
          <div className="terminal-toolbar-info">
            <span className={`status-dot ${activeSession.status}`} />
            <span>{activeServer.username}@{activeServer.host}:{activeServer.port}</span>
            <span className="terminal-status-text">
              {activeSession.status === "connecting"
                ? "连接中"
                : activeSession.status === "connected"
                  ? "已连接"
                  : activeSession.status === "error"
                    ? "连接失败"
                    : "已断开"}
            </span>
            {activeSession.status === "connected" && activeTransport && (
              <span
                className={`terminal-transport-pill${
                  activeTransport.transport === "http" ||
                  (activeTransport.rttMs !== null && activeTransport.rttMs >= 150)
                    ? " warn"
                    : ""
                }`}
                title={
                  activeTransport.transport === "http"
                    ? "WebSocket 连接失败，已降级为 HTTP 轮询"
                    : activeTransport.rttMs !== null
                      ? `WebSocket 往返延迟 ${activeTransport.rttMs} ms`
                      : "WebSocket 通道已建立"
                }
              >
                {activeTransport.transport === "http"
                  ? "HTTP 轮询（高延迟）"
                  : activeTransport.rttMs !== null
                    ? `WS · ${activeTransport.rttMs}ms`
                    : "WS"}
              </span>
            )}
          </div>
          <div className="terminal-toolbar-actions">
            {canReconnect && (
              <button
                className="icon-btn"
                type="button"
                title="重新连接"
                onClick={() => void handleReconnect(activeSession.id)}
              >
                <RefreshCw size={15} />
              </button>
            )}
            <button
              className="icon-btn"
              type="button"
              title="清屏"
              onClick={() => viewRefs.current.get(activeSession.id)?.clear()}
            >
              <Eraser size={15} />
            </button>
            <button
              className="icon-btn"
              type="button"
              title="断开连接"
              disabled={!activeSession.backendSessionId || canReconnect}
              onClick={() => void handleDisconnect(activeSession)}
            >
              <PlugZap size={15} />
            </button>
          </div>
        </div>
      )}

      <div className="terminal-body" onPointerDownCapture={() => {
        if (activeSession?.status === 'disconnected' && !manuallyDisconnectedRef.current.has(activeSession.id)) void handleReconnect(activeSession.id);
      }} onKeyDownCapture={(event) => {
        if (activeSession?.status === 'disconnected' && !manuallyDisconnectedRef.current.has(activeSession.id)) {
          event.preventDefault(); event.stopPropagation(); void handleReconnect(activeSession.id);
        }
      }}>
        {sessions.length === 0 ? (
          <div className="empty-state">
            <TerminalSquare size={30} strokeWidth={1.5} />
            <div className="empty-title">未连接终端</div>
            <div className="empty-hint">选择一台服务器以建立 SSH 连接</div>
          </div>
        ) : (
          sessions.map((s) => {
            const server = resolve(s);
            return server ? (
              <ErrorBoundary
                key={s.id}
                fallback={(msg) => (
                  <div
                    className="terminal-view"
                    style={{
                      display: "flex",
                      visibility: s.id === activeId ? "visible" : "hidden",
                      pointerEvents: s.id === activeId ? "auto" : "none",
                    }}
                  >
                    <div className="empty-state">
                      <div className="empty-title">终端初始化失败</div>
                      <div className="empty-hint">{msg}</div>
                    </div>
                  </div>
                )}
              >
                <TerminalView
                  key={`${s.id}:${s.generation}`}
                  ref={(handle) => {
                    if (handle) viewRefs.current.set(s.id, handle);
                    else viewRefs.current.delete(s.id);
                  }}
                  session={s}
                  server={server}
                  visible={panelVisible && s.id === activeId}
                  disconnectConnectionOnDispose={isOnlySessionForServer(s)}
                  setBackendSessionId={setBackendSessionId}
                  setStatus={setStatus}
                  onConnected={onConnectionReady}
                  onHostKeyChallenge={(challenge) => onHostKeyChallenge(server, s.id, challenge)}
                  onTransportChange={handleTransportChange}
                />
              </ErrorBoundary>
            ) : null;
          })
        )}
      </div>
    </>
  );
}
