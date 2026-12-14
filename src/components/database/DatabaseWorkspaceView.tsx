import { useState } from 'react'
import { Table2, TerminalSquare, X } from 'lucide-react'
import { countDirtyOperations } from '../../lib/dbTableStaging'
import { useDbTableWorkspaceStore, type DbTableTab } from '../../store/dbTableWorkspaceStore'
import { SqlConsoleView } from './SqlConsoleView'
import { TableBrowserView } from './TableBrowserView'

const EMPTY_TABS: DbTableTab[] = []

interface Props {
    sessionId: string
    refresh: () => Promise<void>
}

export function DatabaseWorkspaceView({ sessionId, refresh }: Props) {
    const activeSubTabId = useDbTableWorkspaceStore(
        (state) => state.sessions[sessionId]?.activeSubTabId ?? 'console',
    )
    const tableTabs = useDbTableWorkspaceStore(
        (state) => state.sessions[sessionId]?.tableTabs ?? EMPTY_TABS,
    )
    const [pendingCloseTab, setPendingCloseTab] = useState<{
        id: string
        label: string
        dirtyCount: number
    } | null>(null)

    const activeTableTab =
        activeSubTabId !== 'console'
            ? tableTabs.find((tab) => tab.id === activeSubTabId)
            : undefined
    const showingConsole = !activeTableTab

    const requestCloseTab = (tab: DbTableTab) => {
        const dirtyCount = countDirtyOperations(tab.draft)
        if (dirtyCount > 0) {
            setPendingCloseTab({
                id: tab.id,
                label: `${tab.database}.${tab.table}`,
                dirtyCount,
            })
            return
        }
        useDbTableWorkspaceStore.getState().closeTableTab(sessionId, tab.id)
    }

    return (
        <div className="db-workspace-shell">
            <div className="db-subtabs" role="tablist" aria-label="数据库工作区页签">
                <button
                    type="button"
                    role="tab"
                    aria-selected={showingConsole}
                    className={`db-subtab${showingConsole ? ' active' : ''}`}
                    onClick={() =>
                        useDbTableWorkspaceStore.getState().setActiveSubTab(sessionId, 'console')
                    }
                >
                    <TerminalSquare size={13} />
                    <span>SQL 控制台</span>
                </button>

                {tableTabs.map((tab) => {
                    const active = activeTableTab?.id === tab.id
                    const dirtyCount = countDirtyOperations(tab.draft)
                    return (
                        <div key={tab.id} className={`db-subtab${active ? ' active' : ''}`}>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={active}
                                className="db-subtab-select"
                                title={`${tab.database}.${tab.table}`}
                                onClick={() =>
                                    useDbTableWorkspaceStore
                                        .getState()
                                        .setActiveSubTab(sessionId, tab.id)
                                }
                            >
                                <Table2 size={13} />
                                <span className="db-subtab-label">
                                    {tab.database}.{tab.table}
                                </span>
                                {dirtyCount > 0 && (
                                    <span
                                        className="db-dirty-count"
                                        title={`${dirtyCount} 项未保存修改`}
                                    >
                                        {dirtyCount}
                                    </span>
                                )}
                            </button>
                            <button
                                type="button"
                                className="db-subtab-close"
                                aria-label={`关闭表页签 ${tab.database}.${tab.table}`}
                                onClick={() => requestCloseTab(tab)}
                            >
                                <X size={12} />
                            </button>
                        </div>
                    )
                })}
            </div>

            <div
                className="db-workspace-pane"
                style={{ display: showingConsole ? 'flex' : 'none' }}
            >
                <SqlConsoleView sessionId={sessionId} refresh={refresh} />
            </div>

            {activeTableTab && (
                <div className="db-workspace-pane" style={{ display: 'flex' }}>
                    <TableBrowserView
                        key={activeTableTab.id}
                        sessionId={sessionId}
                        tabId={activeTableTab.id}
                    />
                </div>
            )}

            {pendingCloseTab && (
                <div className="modal-overlay">
                    <div
                        className="modal-card"
                        role="alertdialog"
                        aria-modal="true"
                        aria-labelledby="db-close-subtab-title"
                    >
                        <div className="modal-header">
                            <strong id="db-close-subtab-title">
                                关闭表页签 {pendingCloseTab.label}
                            </strong>
                        </div>
                        <div className="modal-body">
                            <p>
                                当前表还有 {pendingCloseTab.dirtyCount} 项未保存的数据修改，关闭页签将丢弃这些修改。
                            </p>
                        </div>
                        <div className="modal-footer">
                            <button
                                type="button"
                                className="btn"
                                onClick={() => setPendingCloseTab(null)}
                            >
                                取消
                            </button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => {
                                    useDbTableWorkspaceStore
                                        .getState()
                                        .closeTableTab(sessionId, pendingCloseTab.id)
                                    setPendingCloseTab(null)
                                }}
                            >
                                丢弃修改并关闭
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
