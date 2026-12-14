import { useEffect, useState } from 'react'
import { Check, Code2, Copy, RefreshCw } from 'lucide-react'
import CodeMirror from '@uiw/react-codemirror'
import { sql, MySQL } from '@codemirror/lang-sql'
import { EditorView } from '@codemirror/view'
import { getTableDdl } from '../../api/dbMetadata'
import { buildTableTabId } from '../../lib/dbTableQuery'
import { useDbTableWorkspaceStore } from '../../store/dbTableWorkspaceStore'
import { useSqlWorkspaceStore } from '../../store/sqlWorkspaceStore'

const ddlExtensions = [
    sql({ dialect: MySQL }),
    EditorView.editable.of(false),
    EditorView.lineWrapping,
    EditorView.theme({
        '&': { backgroundColor: 'var(--bg-terminal)', color: 'var(--fg)' },
        '.cm-content': { fontFamily: 'var(--font-mono)', fontSize: '12px' },
        '.cm-gutters': {
            backgroundColor: 'var(--bg-terminal)',
            color: 'var(--fg-disabled)',
            border: 'none',
        },
        '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
    }),
]

interface Props {
    sessionId: string
    database: string
    table: string
    ready: boolean
    refreshNonce: number
}

export function TableDdlView({ sessionId, database, table, ready, refreshNonce }: Props) {
    const cacheKey = buildTableTabId(database, table)
    const cachedDdl = useDbTableWorkspaceStore(
        (state) => state.sessions[sessionId]?.ddlsByTable[cacheKey],
    )
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const [copied, setCopied] = useState(false)
    const [localNonce, setLocalNonce] = useState(0)

    useEffect(() => {
        if (!ready) return
        if (cachedDdl && localNonce === 0) return
        const controller = new AbortController()
        setLoading(true)
        setError('')
        void getTableDdl(sessionId, database, table, controller.signal)
            .then((response) => {
                if (controller.signal.aborted) return
                if (response.code === '0000' && response.data) {
                    useDbTableWorkspaceStore
                        .getState()
                        .setTableDdl(sessionId, database, table, response.data)
                } else {
                    setError(response.info || '获取建表 DDL 失败')
                }
            })
            .catch((err: unknown) => {
                if (controller.signal.aborted) return
                setError(err instanceof Error ? err.message : '获取建表 DDL 失败')
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false)
            })
        return () => controller.abort()
    }, [sessionId, database, table, ready, cachedDdl, refreshNonce, localNonce])

    const handleCopy = () => {
        if (!cachedDdl?.ddl) return
        void navigator.clipboard.writeText(cachedDdl.ddl).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
        })
    }

    const openInConsole = () => {
        if (!cachedDdl?.ddl) return
        const sqlStore = useSqlWorkspaceStore.getState()
        const existing = sqlStore.workspaces[sessionId]?.sql ?? ''
        sqlStore.edit(
            sessionId,
            existing ? `${existing}\n\n${cachedDdl.ddl}` : cachedDdl.ddl,
        )
        useDbTableWorkspaceStore.getState().setActiveSubTab(sessionId, 'console')
    }

    return (
        <div className="db-ddl-view">
            <div className="db-ddl-toolbar">
                {cachedDdl && (
                    <span className="db-meta-chip">对象类型: {cachedDdl.objectType}</span>
                )}
                <div className="db-ddl-actions">
                    <button
                        type="button"
                        className="btn"
                        disabled={!cachedDdl?.ddl}
                        onClick={handleCopy}
                    >
                        {copied ? <Check size={13} /> : <Copy size={13} />}
                        {copied ? '已复制' : '复制 DDL'}
                    </button>
                    <button
                        type="button"
                        className="btn"
                        disabled={!cachedDdl?.ddl}
                        onClick={openInConsole}
                    >
                        <Code2 size={13} />
                        在 SQL 控制台打开
                    </button>
                    <button
                        type="button"
                        className="btn"
                        disabled={!ready || loading}
                        onClick={() => setLocalNonce((v) => v + 1)}
                    >
                        <RefreshCw size={13} className={loading ? 'spin' : undefined} />
                        刷新
                    </button>
                </div>
            </div>
            {error && (
                <p className="db-message" role="alert">
                    {error}
                </p>
            )}
            {loading && !cachedDdl ? (
                <p className="db-message" role="status">
                    正在读取 DDL…
                </p>
            ) : cachedDdl ? (
                <div className="db-ddl-editor">
                    <CodeMirror
                        value={cachedDdl.ddl}
                        readOnly
                        editable={false}
                        theme="none"
                        extensions={ddlExtensions}
                    />
                </div>
            ) : null}
        </div>
    )
}
