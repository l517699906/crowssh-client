import { useState } from 'react'
import { KeyRound, RefreshCw } from 'lucide-react'
import { getTableStructure } from '../../api/dbMetadata'
import { useDbTableWorkspaceStore } from '../../store/dbTableWorkspaceStore'
import type { DbTableStructure } from '../../types/database'

interface Props {
    sessionId: string
    database: string
    table: string
    ready: boolean
    structure: DbTableStructure | undefined
    loading: boolean
    error: string
}

function formatBytes(bytes: number | null): string {
    if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—'
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function TableStructureView({
    sessionId,
    database,
    table,
    ready,
    structure,
    loading,
    error,
}: Props) {
    const [refreshing, setRefreshing] = useState(false)
    const [refreshError, setRefreshError] = useState('')

    const forceRefresh = async () => {
        if (!ready || refreshing) return
        setRefreshing(true)
        setRefreshError('')
        try {
            const response = await getTableStructure(sessionId, database, table, true)
            if (response.code === '0000' && response.data) {
                useDbTableWorkspaceStore
                    .getState()
                    .setTableStructure(sessionId, database, table, response.data)
            } else {
                setRefreshError(response.info || '刷新表结构失败')
            }
        } catch (err: unknown) {
            setRefreshError(err instanceof Error ? err.message : '刷新表结构失败')
        } finally {
            setRefreshing(false)
        }
    }

    return (
        <div className="db-structure-view">
            <div className="db-structure-toolbar">
                {structure && (
                    <div className="db-structure-meta">
                        <span className="db-meta-chip">{structure.tableType}</span>
                        {structure.engine && (
                            <span className="db-meta-chip">引擎: {structure.engine}</span>
                        )}
                        {structure.tableCollation && (
                            <span className="db-meta-chip">排序规则: {structure.tableCollation}</span>
                        )}
                        <span className="db-meta-chip">
                            估算行数: {structure.estimatedRows ?? '—'}
                        </span>
                        <span className="db-meta-chip">大小: {formatBytes(structure.sizeBytes)}</span>
                        {structure.primaryKeyColumns.length > 0 && (
                            <span className="db-meta-chip">
                                主键: {structure.primaryKeyColumns.join(', ')}
                            </span>
                        )}
                        {structure.tableComment && (
                            <span className="db-meta-chip" title={structure.tableComment}>
                                注释: {structure.tableComment}
                            </span>
                        )}
                    </div>
                )}
                <button
                    type="button"
                    className="btn"
                    disabled={!ready || loading || refreshing}
                    onClick={() => void forceRefresh()}
                >
                    <RefreshCw size={13} className={refreshing || loading ? 'spin' : undefined} />
                    刷新结构
                </button>
            </div>

            {(error || refreshError) && (
                <p className="db-message" role="alert">
                    {refreshError || error}
                </p>
            )}

            {loading && !structure ? (
                <p className="db-message" role="status">
                    正在加载表结构…
                </p>
            ) : !structure ? null : (
                <div className="db-structure-sections">
                    <section className="db-structure-section">
                        <h4>字段 ({structure.columns.length})</h4>
                        <div className="db-structure-table-wrap">
                            <table className="db-grid db-structure-table">
                                <thead>
                                    <tr>
                                        <th>#</th>
                                        <th>字段名</th>
                                        <th>类型</th>
                                        <th>可空</th>
                                        <th>默认值</th>
                                        <th>额外属性</th>
                                        <th>字符集 / 排序规则</th>
                                        <th>注释</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {structure.columns.map((col) => {
                                        const isPk =
                                            col.keyType === 'PRI' ||
                                            structure.primaryKeyColumns.includes(col.name)
                                        return (
                                            <tr key={col.name}>
                                                <td>{col.ordinal}</td>
                                                <td>
                                                    <span className="db-struct-col-name">
                                                        {isPk && (
                                                            <KeyRound
                                                                size={11}
                                                                className="db-pk-icon"
                                                            />
                                                        )}
                                                        <span>{col.name}</span>
                                                        {col.autoIncrement && (
                                                            <span className="db-badge-tag">AI</span>
                                                        )}
                                                        {col.generated && (
                                                            <span className="db-badge-tag muted">
                                                                生成列
                                                            </span>
                                                        )}
                                                    </span>
                                                </td>
                                                <td className="db-mono">{col.columnType}</td>
                                                <td>{col.nullable ? 'YES' : 'NO'}</td>
                                                <td className="db-mono">
                                                    {col.defaultValue === null ? (
                                                        <span className="db-null">NULL</span>
                                                    ) : (
                                                        col.defaultValue
                                                    )}
                                                </td>
                                                <td>{col.extra || '—'}</td>
                                                <td>
                                                    {col.charset || col.collation
                                                        ? `${col.charset ?? ''} / ${col.collation ?? ''}`
                                                        : '—'}
                                                </td>
                                                <td>{col.comment || '—'}</td>
                                            </tr>
                                        )
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </section>

                    <section className="db-structure-section">
                        <h4>索引 ({structure.indexes.length})</h4>
                        {structure.indexes.length === 0 ? (
                            <p className="db-section-hint">暂无索引记录</p>
                        ) : (
                            <div className="db-structure-table-wrap">
                                <table className="db-grid db-structure-table">
                                    <thead>
                                        <tr>
                                            <th>索引名</th>
                                            <th>唯一</th>
                                            <th>类型</th>
                                            <th>字段序列</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {structure.indexes.map((idx) => (
                                            <tr key={idx.name}>
                                                <td className="db-mono">{idx.name}</td>
                                                <td>{idx.unique ? 'UNIQUE' : 'NON-UNIQUE'}</td>
                                                <td>{idx.indexType || '—'}</td>
                                                <td className="db-mono">{idx.columns.join(', ')}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </section>

                    <section className="db-structure-section">
                        <h4>外键 ({structure.foreignKeys.length})</h4>
                        {structure.foreignKeys.length === 0 ? (
                            <p className="db-section-hint">暂无外键约束</p>
                        ) : (
                            <div className="db-structure-table-wrap">
                                <table className="db-grid db-structure-table">
                                    <thead>
                                        <tr>
                                            <th>约束名</th>
                                            <th>字段</th>
                                            <th>引用目标</th>
                                            <th>ON UPDATE</th>
                                            <th>ON DELETE</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {structure.foreignKeys.map((fk) => (
                                            <tr key={`${fk.constraintName}:${fk.columnName}`}>
                                                <td className="db-mono">{fk.constraintName}</td>
                                                <td className="db-mono">{fk.columnName}</td>
                                                <td className="db-mono">
                                                    {fk.referencedDatabase}.{fk.referencedTable}.
                                                    {fk.referencedColumn}
                                                </td>
                                                <td>{fk.updateRule || '—'}</td>
                                                <td>{fk.deleteRule || '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </section>
                </div>
            )}
        </div>
    )
}
