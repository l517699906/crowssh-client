import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
    Activity,
    ChevronRight,
    Code2,
    Columns3,
    Database,
    Eye,
    FileCode2,
    KeyRound,
    LoaderCircle,
    Pencil,
    Plus,
    RefreshCw,
    Search,
    Table2,
    Trash2,
} from 'lucide-react'
import type { useDbConnections } from '../../hooks/useDbConnections'
import type { useDbSessions } from '../../hooks/useDbSessions'
import type { DbConnectionConfig, DbSchema, DbSession } from '../../types/database'
import * as metadata from '../../api/dbMetadata'
import { ensureSessionDatabases } from '../../lib/dbMetadataLoader'
import { useDbTableWorkspaceStore } from '../../store/dbTableWorkspaceStore'
import { useSqlWorkspaceStore } from '../../store/sqlWorkspaceStore'
import { useWorkbenchStore } from '../../store/workbenchStore'

interface Props {
    connections: ReturnType<typeof useDbConnections>
    sessions: ReturnType<typeof useDbSessions>
    activeId: string | null
    onAdd: () => void
    onEdit: (connection: DbConnectionConfig) => void
    onDelete: (connection: DbConnectionConfig) => void
}

function formatCompactCount(count: number | null): string | null {
    if (count === null || count === undefined || !Number.isFinite(count)) return null
    if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
    if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`
    return String(count)
}

function SchemaTree({ sessionId }: { sessionId: string }) {
    const databases = useDbTableWorkspaceStore(
        (state) => state.sessions[sessionId]?.databases ?? null,
    )
    const includeSystem = useDbTableWorkspaceStore(
        (state) => state.sessions[sessionId]?.includeSystem ?? false,
    )
    const tables = useDbTableWorkspaceStore(
        useShallow((state) => state.sessions[sessionId]?.tablesByDb ?? {}),
    )
    const activeSubTabId = useDbTableWorkspaceStore(
        (state) => state.sessions[sessionId]?.activeSubTabId ?? 'console',
    )

    const [details, setDetails] = useState<Record<string, DbSchema>>({})
    const [error, setError] = useState('')
    const [loadingRoot, setLoadingRoot] = useState(false)
    const [loadingDbs, setLoadingDbs] = useState<Record<string, boolean>>({})
    const [loadingTables, setLoadingTables] = useState<Record<string, boolean>>({})
    const [searchText, setSearchText] = useState('')
    const requests = useRef<AbortController | null>(null)
    const inflightDbs = useRef(new Set<string>())
    const inflightTables = useRef(new Set<string>())

    useEffect(() => {
        const controller = new AbortController()
        requests.current = controller
        inflightDbs.current.clear()
        inflightTables.current.clear()
        setDetails({})
        setLoadingDbs({})
        setLoadingTables({})
        return () => {
            controller.abort()
        }
    }, [sessionId])

    useEffect(() => {
        if (databases !== null) {
            setLoadingRoot(false)
            return
        }
        let cancelled = false
        setLoadingRoot(true)
        setError('')
        void ensureSessionDatabases(sessionId, includeSystem).then((errMsg) => {
            if (cancelled) return
            if (errMsg) setError(errMsg)
            setLoadingRoot(false)
        })
        return () => {
            cancelled = true
        }
    }, [sessionId, includeSystem, databases])

    const loadDatabaseTables = async (database: string) => {
        const controller = requests.current
        if (!controller || controller.signal.aborted || inflightDbs.current.has(database)) return
        inflightDbs.current.add(database)
        setLoadingDbs((prev) => ({ ...prev, [database]: true }))
        setError('')
        try {
            const response = await metadata.listTables(sessionId, database, controller.signal)
            if (controller.signal.aborted) return
            if (response.code === '0000' && response.data) {
                useDbTableWorkspaceStore.getState().setTables(sessionId, database, response.data)
            } else {
                setError(response.info)
            }
        } finally {
            inflightDbs.current.delete(database)
            if (!controller.signal.aborted) {
                setLoadingDbs((prev) => {
                    const next = { ...prev }
                    delete next[database]
                    return next
                })
            }
        }
    }

    const loadTableColumns = async (database: string, tableName: string) => {
        const controller = requests.current
        const key = JSON.stringify([database, tableName])
        if (!controller || controller.signal.aborted || inflightTables.current.has(key)) return
        inflightTables.current.add(key)
        setLoadingTables((prev) => ({ ...prev, [key]: true }))
        setError('')
        try {
            const response = await metadata.describeTable(
                sessionId,
                database,
                tableName,
                controller.signal,
            )
            if (controller.signal.aborted) return
            if (response.code === '0000' && response.data) {
                setDetails((old) => ({ ...old, [key]: response.data! }))
            } else {
                setError(response.info)
            }
        } finally {
            inflightTables.current.delete(key)
            if (!controller.signal.aborted) {
                setLoadingTables((prev) => {
                    const next = { ...prev }
                    delete next[key]
                    return next
                })
            }
        }
    }

    const insertQualifiedName = (database: string, table: string) => {
        const quote = (name: string) => '`' + name.replace(/`/g, '``') + '`'
        const store = useSqlWorkspaceStore.getState()
        const workspace = store.workspaces[sessionId]
        if (workspace) {
            store.edit(
                sessionId,
                workspace.sql + (workspace.sql ? '\n' : '') + quote(database) + '.' + quote(table),
            )
        }
        useDbTableWorkspaceStore.getState().setActiveSubTab(sessionId, 'console')
        useWorkbenchStore.getState().open({ id: sessionId, kind: 'sql' })
    }

    const openTable = (
        database: string,
        tableName: string,
        view: 'data' | 'structure' | 'ddl' = 'data',
    ) => {
        useDbTableWorkspaceStore.getState().openTableTab(sessionId, database, tableName, view)
        useWorkbenchStore.getState().open({ id: sessionId, kind: 'sql' })
    }

    const query = searchText.trim().toLowerCase()
    const visibleDatabases = useMemo(() => {
        const list = databases ?? []
        if (!query) return list
        return list.filter((db) => {
            if (db.toLowerCase().includes(query)) return true
            const dbTables = tables[db]
            return Boolean(dbTables?.some((item) => item.name.toLowerCase().includes(query)))
        })
    }, [databases, tables, query])

    return (
        <section className="db-schema" aria-label="数据库结构">
            <div className="db-view-heading">
                <strong>
                    <Database size={13} />
                    数据库结构
                </strong>
                <div className="db-heading-actions">
                    <button
                        type="button"
                        className={`icon-btn${includeSystem ? ' active' : ''}`}
                        title={includeSystem ? '隐藏系统库' : '显示系统库'}
                        aria-label="切换系统库"
                        aria-pressed={includeSystem}
                        onClick={() =>
                            useDbTableWorkspaceStore
                                .getState()
                                .setIncludeSystem(sessionId, !includeSystem)
                        }
                    >
                        <Eye size={13} />
                    </button>
                    <button
                        type="button"
                        className="icon-btn"
                        disabled={loadingRoot}
                        title="刷新数据库结构"
                        aria-label="刷新结构"
                        onClick={() => {
                            setDetails({})
                            useDbTableWorkspaceStore.getState().invalidateSessionMetadata(sessionId)
                        }}
                    >
                        <RefreshCw size={14} className={loadingRoot ? 'spin' : undefined} />
                    </button>
                </div>
            </div>

            <div className="db-schema-search">
                <Search size={12} className="db-schema-search-icon" />
                <input
                    type="search"
                    value={searchText}
                    onChange={(event) => setSearchText(event.target.value)}
                    placeholder="过滤库名或已加载表…"
                    aria-label="过滤库表"
                />
            </div>

            {!loadingRoot && !error && (databases?.length ?? 0) === 0 && (
                <p className="db-section-hint">当前账号下没有可见数据库。</p>
            )}
            {loadingRoot && (
                <p className="db-message" role="status">
                    读取结构中…
                </p>
            )}
            {error && (
                <p className="db-message" role="alert">
                    {error}
                </p>
            )}

            {visibleDatabases.map((database) => {
                const dbBusy = Boolean(loadingDbs[database])
                const allTables = tables[database]
                const filteredTables = allTables
                    ? !query || database.toLowerCase().includes(query)
                        ? allTables
                        : allTables.filter((t) => t.name.toLowerCase().includes(query))
                    : undefined

                return (
                    <details
                        key={database}
                        onToggle={(event) => {
                            if (event.currentTarget.open && !allTables && !dbBusy) {
                                void loadDatabaseTables(database)
                            }
                        }}
                    >
                        <summary>
                            <ChevronRight size={12} className="db-tree-chevron" />
                            <Database size={13} />
                            <span>{database}</span>
                            {dbBusy ? (
                                <LoaderCircle size={11} className="spin" />
                            ) : (
                                allTables && <small>{allTables.length}</small>
                            )}
                        </summary>
                        {!allTables && !dbBusy && (
                            <button
                                type="button"
                                className="btn"
                                onClick={() => void loadDatabaseTables(database)}
                            >
                                加载表
                            </button>
                        )}
                        {filteredTables?.length === 0 && (
                            <p className="db-section-hint">
                                {query ? '没有匹配的表或视图' : '暂无表或视图'}
                            </p>
                        )}
                        {filteredTables?.map((table) => {
                            const detailKey = JSON.stringify([database, table.name])
                            const tableBusy = Boolean(loadingTables[detailKey])
                            const isActiveTable =
                                activeSubTabId ===
                                `${encodeURIComponent(database)}.${encodeURIComponent(table.name)}`
                            const compactRows = formatCompactCount(table.estimatedRows)

                            return (
                                <details
                                    className={`db-schema-table${isActiveTable ? ' active-table' : ''}`}
                                    key={table.name}
                                    onToggle={(event) => {
                                        event.stopPropagation()
                                        if (
                                            event.currentTarget.open &&
                                            !details[detailKey] &&
                                            !tableBusy
                                        ) {
                                            void loadTableColumns(database, table.name)
                                        }
                                    }}
                                >
                                    <summary
                                        onClick={(event) => {
                                            const target = event.target as HTMLElement
                                            if (target.closest('[data-tree-open-table="true"]')) {
                                                event.preventDefault()
                                                openTable(database, table.name, 'data')
                                            }
                                        }}
                                    >
                                        <ChevronRight size={12} className="db-tree-chevron" />
                                        <span
                                            className="db-tree-table-link"
                                            data-tree-open-table="true"
                                            title={`打开 ${database}.${table.name} 数据视图`}
                                        >
                                            <Table2 size={13} />
                                            <span className="db-tree-table-name">{table.name}</span>
                                        </span>
                                        <small>
                                            {table.kind === 'VIEW'
                                                ? '视图'
                                                : compactRows !== null
                                                    ? `~${compactRows}`
                                                    : '表'}
                                        </small>
                                    </summary>
                                    <div className="db-tree-actions">
                                        <button
                                            type="button"
                                            className="btn"
                                            title="查看表数据"
                                            onClick={() => openTable(database, table.name, 'data')}
                                        >
                                            <Table2 size={12} />
                                            数据
                                        </button>
                                        <button
                                            type="button"
                                            className="btn"
                                            title="查看表结构"
                                            onClick={() =>
                                                openTable(database, table.name, 'structure')
                                            }
                                        >
                                            <Columns3 size={12} />
                                            结构
                                        </button>
                                        <button
                                            type="button"
                                            className="btn"
                                            title="查看建表 DDL"
                                            onClick={() => openTable(database, table.name, 'ddl')}
                                        >
                                            <FileCode2 size={12} />
                                            DDL
                                        </button>
                                        <button
                                            type="button"
                                            className="btn"
                                            title="插入完整表名到 SQL 控制台"
                                            onClick={() =>
                                                insertQualifiedName(database, table.name)
                                            }
                                        >
                                            <Code2 size={12} />
                                            引用
                                        </button>
                                    </div>
                                    {!details[detailKey] && (
                                        <button
                                            type="button"
                                            className="btn"
                                            disabled={tableBusy}
                                            onClick={() => void loadTableColumns(database, table.name)}
                                        >
                                            {tableBusy ? '加载字段中…' : '加载字段'}
                                        </button>
                                    )}
                                    {details[detailKey]?.columns.map((column) => (
                                        <p className="db-schema-column" key={column.ordinal}>
                                            <span className="db-column-name">
                                                {column.keyType === 'PRI' && (
                                                    <KeyRound size={11} />
                                                )}
                                                {column.name}
                                            </span>{' '}
                                            <small>
                                                {column.typeName}
                                                {column.nullable ? '' : ' NOT NULL'}{' '}
                                                {column.keyType}
                                            </small>
                                            {column.indexes?.map((index) => (
                                                <small
                                                    key={`${index.name}:${index.position}`}
                                                    style={{ display: 'block' }}
                                                >
                                                    {index.name} · 第{index.position}列 ·{' '}
                                                    {index.unique ? '唯一' : '普通'} · {index.type}
                                                </small>
                                            ))}
                                            {!column.indexes && column.indexName && (
                                                <small style={{ display: 'block' }}>
                                                    {column.indexName}
                                                </small>
                                            )}
                                        </p>
                                    ))}
                                </details>
                            )
                        })}
                    </details>
                )
            })}
        </section>
    )
}

const capabilityNames: Record<string, string> = {
    INSTANCE: '实例指标',
    PROCESSES: '进程诊断',
    LOCKS: '锁诊断',
}
const capabilityLabels: Record<string, string> = {
    AVAILABLE: '可用',
    PERMISSION_DENIED: '权限不足',
    DISABLED: '采集关闭',
    UNSUPPORTED: '版本不支持',
    TEMPORARILY_UNAVAILABLE: '暂时不可用',
}

function Capabilities({
    session,
    refresh,
}: {
    session: DbSession
    refresh: () => Promise<void>
}) {
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const pending = useRef(false)
    const reload = async () => {
        if (pending.current) return
        pending.current = true
        setBusy(true)
        setError('')
        try {
            const response = await metadata.refreshCapabilities(session.dbSessionId)
            if (response.code !== '0000') setError(response.info)
            else await refresh()
        } finally {
            pending.current = false
            setBusy(false)
        }
    }
    return (
        <details className="db-capabilities" aria-label="诊断能力">
            <summary>
                <ChevronRight size={12} className="db-tree-chevron" />
                <Activity size={13} />
                <strong>诊断能力</strong>
                <span>
                    {
                        Object.values(session.capabilityStates ?? {}).filter(
                            (state) => state === 'AVAILABLE',
                        ).length
                    }{' '}
                    项可用
                </span>
            </summary>
            <div className="db-view-heading">
                <span className="db-section-hint">当前账号的采集权限</span>
                <button
                    className="icon-btn"
                    aria-label="刷新诊断能力"
                    disabled={busy || session.consoleLaneStatus !== 'READY'}
                    onClick={() => void reload()}
                >
                    <RefreshCw size={14} />
                </button>
            </div>
            {Object.entries(capabilityNames).map(([kind, label]) => (
                <div className="db-capability-row" key={kind}>
                    <span>{label}</span>
                    <span
                        className={
                            session.capabilityStates?.[kind] === 'AVAILABLE'
                                ? 'db-status-ready'
                                : 'db-status-muted'
                        }
                    >
                        {capabilityLabels[session.capabilityStates?.[kind] ?? ''] ?? '未探测'}
                    </span>
                </div>
            ))}
            {busy && (
                <p className="db-message" role="status">
                    重新探测中…
                </p>
            )}
            {error && (
                <p className="db-message" role="alert">
                    {error}
                </p>
            )}
        </details>
    )
}

export function DatabaseView({
    connections,
    sessions,
    activeId,
    onAdd,
    onEdit,
    onDelete,
}: Props) {
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const session = useSqlWorkspaceStore((state) =>
        activeId ? state.workspaces[activeId]?.session : undefined,
    )
    const readyConnectionIds = useSqlWorkspaceStore(
        useShallow((state) => {
            const ids = new Set<string>()
            for (const ws of Object.values(state.workspaces)) {
                if (ws.session.lifecycleStatus === 'READY') {
                    ids.add(ws.session.connectionId)
                }
            }
            return [...ids]
        }),
    )
    const readyConnSet = useMemo(() => new Set(readyConnectionIds), [readyConnectionIds])
    const key = session
        ? `${session.connectionId}:${session.configVersion}:${session.sessionGeneration}:${session.dbSessionId}`
        : ''

    const open = (connection: DbConnectionConfig) => {
        if (sessions.openingIds.includes(connection.connectionId)) return
        const existing = Object.values(useSqlWorkspaceStore.getState().workspaces).find(
            (item) =>
                item.session.connectionId === connection.connectionId &&
                item.session.lifecycleStatus === 'READY',
        )
        if (existing) useWorkbenchStore.getState().open({ id: existing.session.dbSessionId, kind: 'sql' })
        else void sessions.openSession(connection.connectionId)
    }

    return (
        <div className="db-view">
            <div className="panel-header">
                <span className="panel-title">
                    <Database size={14} />
                    数据库
                </span>
                <div className="panel-actions">
                    <button
                        className="icon-btn"
                        title="刷新连接列表"
                        aria-label="刷新连接"
                        disabled={connections.loading}
                        onClick={() => {
                            void connections.refresh()
                            void sessions.refresh()
                        }}
                    >
                        <RefreshCw size={16} className={connections.loading ? 'spin' : undefined} />
                    </button>
                    <button
                        className="icon-btn"
                        title="新建 MySQL 连接"
                        aria-label="新建数据库连接"
                        onClick={onAdd}
                    >
                        <Plus size={18} />
                    </button>
                </div>
            </div>
            {(connections.error || sessions.error) && (
                <p className="server-error" role="alert">
                    {connections.error || sessions.error}
                </p>
            )}
            {connections.loading && !connections.connections.length ? (
                <div className="empty-state" role="status">
                    <LoaderCircle size={28} strokeWidth={1.5} className="spin" />
                    <div className="empty-title">正在读取连接列表</div>
                </div>
            ) : !connections.connections.length ? (
                <div className="empty-state">
                    <Database size={28} strokeWidth={1.5} />
                    <div className="empty-title">还没有数据库连接</div>
                    <div className="empty-hint">添加 MySQL 连接，开始查询与管理数据</div>
                    <button className="btn btn-primary" onClick={onAdd}>
                        <Plus size={14} />
                        新建连接
                    </button>
                </div>
            ) : (
                <div className="db-sidebar-content">
                    <section className="db-connections" aria-label="已保存的连接">
                        <div className="server-list db-connection-list">
                            {connections.connections.map((connection) => {
                                const opening = sessions.openingIds.includes(
                                    connection.connectionId,
                                )
                                const connected = readyConnSet.has(connection.connectionId)
                                return (
                                    <div
                                        className={`server-item db-connection-row${(selectedId ?? session?.connectionId) === connection.connectionId ? ' selected' : ''}`}
                                        key={connection.connectionId}
                                        onClick={() => setSelectedId(connection.connectionId)}
                                    >
                                        <button
                                            className="db-connection-select"
                                            aria-label={`选择连接 ${connection.connectionName}`}
                                            aria-pressed={
                                                (selectedId ?? session?.connectionId) ===
                                                connection.connectionId
                                            }
                                            title="单击选中，双击打开连接"
                                            onDoubleClick={() => open(connection)}
                                            onKeyDown={(event) => {
                                                if (event.key === 'Enter') {
                                                    event.preventDefault()
                                                    open(connection)
                                                }
                                            }}
                                        >
                                            {opening ? (
                                                <LoaderCircle
                                                    size={16}
                                                    className="server-item-icon spin"
                                                />
                                            ) : (
                                                <Database size={16} className="server-item-icon" />
                                            )}
                                            <span className="server-info">
                                                <span className="server-name">
                                                    {connection.connectionName}
                                                    {connected && (
                                                        <span
                                                            className="db-conn-online-dot"
                                                            title="已连接"
                                                        />
                                                    )}
                                                </span>
                                                <span
                                                    className="server-addr"
                                                    title={`${connection.username}@${connection.host}:${connection.port}`}
                                                >
                                                    {connection.username}@{connection.host}:
                                                    {connection.port}
                                                </span>
                                            </span>
                                        </button>
                                        <div
                                            className="server-actions"
                                            onDoubleClick={(event) => event.stopPropagation()}
                                        >
                                            <button
                                                className="icon-btn"
                                                title="编辑连接"
                                                aria-label={`编辑连接 ${connection.connectionName}`}
                                                onClick={() => onEdit(connection)}
                                            >
                                                <Pencil size={14} />
                                            </button>
                                            <button
                                                className="icon-btn danger"
                                                title="删除连接"
                                                aria-label={`删除连接 ${connection.connectionName}`}
                                                onClick={() => onDelete(connection)}
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    </section>
                    {session?.lifecycleStatus === 'READY' ? (
                        <section className="db-current-session" aria-label="当前数据库会话">
                            <SchemaTree key={key} sessionId={session.dbSessionId} />
                            <Capabilities
                                key={session.dbSessionId}
                                session={session}
                                refresh={sessions.refresh}
                            />
                        </section>
                    ) : (
                        <div className="db-session-placeholder">
                            <Table2 size={22} strokeWidth={1.5} />
                            <strong>{session ? '连接不可用' : '连接后浏览数据库'}</strong>
                            <p>
                                {session
                                    ? '重新打开连接以恢复结构浏览，原有 SQL 草稿会保留。'
                                    : '打开一个连接，即可查看库表结构并编写 SQL。'}
                            </p>
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}
