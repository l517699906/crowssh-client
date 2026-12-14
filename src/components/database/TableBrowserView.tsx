import { useEffect, useState } from 'react'
import { Code2, Columns3, FileCode2, Lock, RefreshCw, Table2 } from 'lucide-react'
import { getTableStructure } from '../../api/dbMetadata'
import {
    useDbTableWorkspaceStore,
    type DbTableViewMode,
} from '../../store/dbTableWorkspaceStore'
import { useSqlWorkspaceStore } from '../../store/sqlWorkspaceStore'
import { TableDataView } from './TableDataView'
import { TableDdlView } from './TableDdlView'
import { TableStructureView } from './TableStructureView'

interface Props {
    sessionId: string
    tabId: string
}

export function TableBrowserView({ sessionId, tabId }: Props) {
    const tab = useDbTableWorkspaceStore((state) =>
        state.sessions[sessionId]?.tableTabs.find((item) => item.id === tabId),
    )
    const structure = useDbTableWorkspaceStore(
        (state) => state.sessions[sessionId]?.structuresByTable[tabId],
    )
    const ready = useSqlWorkspaceStore(
        (state) => state.workspaces[sessionId]?.session.lifecycleStatus === 'READY',
    )

    const [structureLoading, setStructureLoading] = useState(false)
    const [structureError, setStructureError] = useState('')

    useEffect(() => {
        if (!tab || !ready || structure) {
            setStructureLoading(false)
            return
        }
        const controller = new AbortController()
        setStructureLoading(true)
        setStructureError('')
        void getTableStructure(sessionId, tab.database, tab.table, false, controller.signal)
            .then((response) => {
                if (controller.signal.aborted) return
                if (response.code === '0000' && response.data) {
                    useDbTableWorkspaceStore
                        .getState()
                        .setTableStructure(sessionId, tab.database, tab.table, response.data)
                } else {
                    setStructureError(response.info || '获取表结构失败')
                }
            })
            .catch((err: unknown) => {
                if (controller.signal.aborted) return
                setStructureError(err instanceof Error ? err.message : '获取表结构失败')
            })
            .finally(() => {
                if (!controller.signal.aborted) setStructureLoading(false)
            })
        return () => controller.abort()
    }, [sessionId, tab, ready, structure])

    if (!tab) return null

    const setView = (view: DbTableViewMode) => {
        useDbTableWorkspaceStore.getState().setTableView(sessionId, tab.id, view)
    }

    const queryInConsole = () => {
        const quote = (name: string) => '`' + name.replace(/`/g, '``') + '`'
        const sqlText = `SELECT * FROM ${quote(tab.database)}.${quote(tab.table)} LIMIT 100;`
        const sqlStore = useSqlWorkspaceStore.getState()
        const existing = sqlStore.workspaces[sessionId]?.sql ?? ''
        sqlStore.edit(sessionId, existing ? `${existing}\n\n${sqlText}` : sqlText)
        useDbTableWorkspaceStore.getState().setActiveSubTab(sessionId, 'console')
    }

    const refreshAll = () => {
        const tableStore = useDbTableWorkspaceStore.getState()
        tableStore.invalidateTableCache(sessionId, tab.database, tab.table)
        tableStore.bumpTableRefresh(sessionId, tab.id)
    }

    return (
        <div className="db-table-browser">
            <div className="db-table-header">
                <div className="db-table-breadcrumb" title={`${tab.database}.${tab.table}`}>
                    <Table2 size={14} className="db-table-icon" />
                    <span className="db-breadcrumb-db">{tab.database}</span>
                    <span className="db-breadcrumb-sep">/</span>
                    <strong className="db-breadcrumb-table">{tab.table}</strong>
                    {structure && !structure.editable && (
                        <span
                            className="db-readonly-badge"
                            title={structure.readOnlyReason ?? '该表当前只读'}
                        >
                            <Lock size={11} />
                            只读{structure.readOnlyReason ? `（${structure.readOnlyReason}）` : ''}
                        </span>
                    )}
                </div>

                <div className="db-segmented-tabs" role="tablist" aria-label="表视图模式">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab.activeView === 'data'}
                        className={tab.activeView === 'data' ? 'active' : undefined}
                        onClick={() => setView('data')}
                    >
                        <Table2 size={13} />
                        数据
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab.activeView === 'structure'}
                        className={tab.activeView === 'structure' ? 'active' : undefined}
                        onClick={() => setView('structure')}
                    >
                        <Columns3 size={13} />
                        结构
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab.activeView === 'ddl'}
                        className={tab.activeView === 'ddl' ? 'active' : undefined}
                        onClick={() => setView('ddl')}
                    >
                        <FileCode2 size={13} />
                        DDL
                    </button>
                </div>

                <div className="db-table-header-actions">
                    <button
                        type="button"
                        className="btn"
                        onClick={queryInConsole}
                        title="在 SQL 控制台中打开 SELECT 语句"
                    >
                        <Code2 size={13} />
                        在 SQL 控制台查询
                    </button>
                    <button
                        type="button"
                        className="icon-btn"
                        disabled={!ready}
                        title="刷新表元数据与内容"
                        aria-label="刷新表"
                        onClick={refreshAll}
                    >
                        <RefreshCw size={14} className={structureLoading ? 'spin' : undefined} />
                    </button>
                </div>
            </div>

            <div className="db-table-body">
                {tab.activeView === 'data' ? (
                    <TableDataView
                        sessionId={sessionId}
                        tab={tab}
                        ready={ready}
                        structure={structure}
                    />
                ) : tab.activeView === 'structure' ? (
                    <TableStructureView
                        sessionId={sessionId}
                        database={tab.database}
                        table={tab.table}
                        ready={ready}
                        structure={structure}
                        loading={structureLoading}
                        error={structureError}
                    />
                ) : (
                    <TableDdlView
                        sessionId={sessionId}
                        database={tab.database}
                        table={tab.table}
                        ready={ready}
                        refreshNonce={tab.refreshNonce}
                    />
                )}
            </div>
        </div>
    )
}
