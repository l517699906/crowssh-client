import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    ArrowDown,
    ArrowUp,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Copy,
    Eye,
    Filter,
    KeyRound,
    Maximize2,
    Plus,
    RefreshCw,
    RotateCcw,
    Save,
    Search,
    Trash2,
    Undo2,
    X,
} from 'lucide-react'
import { applyTableMutations, queryTableRows } from '../../api/dbTable'
import {
    compileTableFilters,
    cycleColumnSort,
    FILTER_OPERATOR_META,
    FILTER_OPERATOR_OPTIONS,
    type DbTableFilterDraft,
} from '../../lib/dbTableQuery'
import {
    buildTableApplyPayload,
    countDirtyOperations,
    extractPrimaryKey,
    getEffectiveCellValue,
    hasDirtyChanges,
    isCellDirty,
    isRowMarkedDeleted,
    serializePrimaryKey,
} from '../../lib/dbTableStaging'
import { useDbTableWorkspaceStore, type DbTableTab } from '../../store/dbTableWorkspaceStore'
import type {
    DbResultColumn,
    DbTableColumnDetail,
    DbTableMutationResponse,
    DbTableRowsPage,
    DbTableStructure,
} from '../../types/database'

interface Props {
    sessionId: string
    tab: DbTableTab
    ready: boolean
    structure: DbTableStructure | undefined
}

type ActiveEditorState =
    | {
          kind: 'existing'
          pkKey: string
          primaryKey: Record<string, string | null>
          columnName: string
          originalValue: string | null
          draftText: string
          isNull: boolean
      }
    | {
          kind: 'insert'
          localId: string
          columnName: string
          draftText: string
          isNull: boolean
      }

type CellDetailModal = {
    columnName: string
    value: string | null
    editable: boolean
    mode:
        | { kind: 'readonly' }
        | {
              kind: 'existing'
              pkKey: string
              primaryKey: Record<string, string | null>
              originalValue: string | null
          }
        | { kind: 'insert'; localId: string }
}

export function TableDataView({ sessionId, tab, ready, structure }: Props) {
    const store = useDbTableWorkspaceStore.getState
    const [pageData, setPageData] = useState<DbTableRowsPage | null>(null)
    const [loading, setLoading] = useState(false)
    const [saving, setSaving] = useState(false)
    const [dryRunPending, setDryRunPending] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [quickSearchInput, setQuickSearchInput] = useState(tab.quickSearch)
    const [filterOpen, setFilterOpen] = useState(tab.filters.length > 0)
    const [filterDrafts, setFilterDrafts] = useState<DbTableFilterDraft[]>(tab.filters)
    const [filterError, setFilterError] = useState('')
    const [selectedRows, setSelectedRows] = useState<Record<string, Record<string, string | null>>>({})
    const [selectedInserts, setSelectedInserts] = useState<Set<string>>(() => new Set())
    const [editingCell, setEditingCell] = useState<ActiveEditorState | null>(null)
    const [detailModal, setDetailModal] = useState<CellDetailModal | null>(null)
    const [detailText, setDetailText] = useState('')
    const [detailIsNull, setDetailIsNull] = useState(false)
    const [previewSqlOpen, setPreviewSqlOpen] = useState(false)
    const [dryRunResult, setDryRunResult] = useState<DbTableMutationResponse | null>(null)
    const [pendingActionConfirm, setPendingActionConfirm] = useState<{
        label: string
        run: () => void
    } | null>(null)
    const [copiedCellKey, setCopiedCellKey] = useState<string | null>(null)
    const insertCounter = useRef(0)

    useEffect(() => {
        setQuickSearchInput(tab.quickSearch)
        setFilterDrafts(tab.filters)
    }, [tab.id, tab.quickSearch, tab.filters])

    const dirtyCount = countDirtyOperations(tab.draft)
    const dirty = dirtyCount > 0

    const columns: DbResultColumn[] = useMemo(() => {
        if (pageData?.columns?.length) return pageData.columns
        if (structure?.columns?.length) {
            return structure.columns.map((col) => ({
                ordinal: col.ordinal,
                label: col.name,
                typeName: col.columnType,
                jdbcType: 0,
                nullable: col.nullable,
                precision: col.numericPrecision,
                scale: col.numericScale,
            }))
        }
        return []
    }, [pageData?.columns, structure?.columns])

    const columnDetailMap = useMemo(() => {
        const map = new Map<string, DbTableColumnDetail>()
        for (const col of structure?.columns ?? []) {
            map.set(col.name, col)
        }
        return map
    }, [structure?.columns])

    const primaryKeyColumns = useMemo(
        () => pageData?.primaryKeyColumns ?? structure?.primaryKeyColumns ?? [],
        [pageData?.primaryKeyColumns, structure?.primaryKeyColumns],
    )
    const pkSet = useMemo(() => new Set(primaryKeyColumns), [primaryKeyColumns])
    const editable = pageData?.editable ?? structure?.editable ?? false
    const readOnlyReason = pageData?.readOnlyReason ?? structure?.readOnlyReason ?? null

    useEffect(() => {
        if (!ready) return
        const controller = new AbortController()
        setLoading(true)
        setError('')

        let compiledFilters: ReturnType<typeof compileTableFilters> = []
        try {
            compiledFilters = compileTableFilters(tab.filters)
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : '筛选条件无效')
            setLoading(false)
            return
        }

        void queryTableRows(
            {
                dbSessionId: sessionId,
                database: tab.database,
                table: tab.table,
                page: tab.page,
                pageSize: tab.pageSize,
                sorts: tab.sorts,
                filters: compiledFilters,
                quickSearch: tab.quickSearch.trim() || undefined,
                countMode: tab.countMode,
            },
            controller.signal,
        )
            .then((response) => {
                if (controller.signal.aborted) return
                if (response.code === '0000' && response.data) {
                    setPageData(response.data)
                    setSelectedRows({})
                    setSelectedInserts(new Set())
                } else {
                    setError(response.info || '读取表数据失败')
                }
            })
            .catch((err: unknown) => {
                if (controller.signal.aborted) return
                setError(err instanceof Error ? err.message : '读取表数据失败')
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false)
            })

        return () => controller.abort()
    }, [
        ready,
        sessionId,
        tab.database,
        tab.table,
        tab.page,
        tab.pageSize,
        tab.countMode,
        tab.sorts,
        tab.filters,
        tab.quickSearch,
        tab.refreshNonce,
    ])

    const guardDirty = useCallback(
        (label: string, action: () => void) => {
            if (hasDirtyChanges(useDbTableWorkspaceStore.getState().sessions[sessionId]?.tableTabs.find((t) => t.id === tab.id)?.draft ?? tab.draft)) {
                setPendingActionConfirm({ label, run: action })
                return
            }
            action()
        },
        [sessionId, tab.id, tab.draft],
    )

    const applyFilters = () => {
        try {
            compileTableFilters(filterDrafts)
            setFilterError('')
            guardDirty('应用筛选条件将放弃当前未保存修改，是否继续？', () => {
                store().discardTableDraft(sessionId, tab.id)
                store().updateTableQuery(sessionId, tab.id, {
                    filters: filterDrafts,
                    page: 1,
                })
            })
        } catch (err: unknown) {
            setFilterError(err instanceof Error ? err.message : '筛选条件格式无效')
        }
    }

    const resetFilters = () => {
        setFilterError('')
        if (filterDrafts.length === 0 && tab.filters.length === 0) return
        guardDirty('清空筛选将放弃当前未保存修改，是否继续？', () => {
            store().discardTableDraft(sessionId, tab.id)
            setFilterDrafts([])
            store().updateTableQuery(sessionId, tab.id, { filters: [], page: 1 })
        })
    }

    const applyQuickSearch = () => {
        if (quickSearchInput === tab.quickSearch) {
            guardDirty('重新搜索将放弃当前未保存修改，是否继续？', () => {
                store().discardTableDraft(sessionId, tab.id)
                store().bumpTableRefresh(sessionId, tab.id)
            })
            return
        }
        guardDirty('搜索将放弃当前未保存修改，是否继续？', () => {
            store().discardTableDraft(sessionId, tab.id)
            store().updateTableQuery(sessionId, tab.id, {
                quickSearch: quickSearchInput,
                page: 1,
            })
        })
    }

    const addEmptyFilter = () => {
        const defaultColumn = columns[0]?.label ?? ''
        if (!defaultColumn) return
        setFilterOpen(true)
        setFilterDrafts((prev) => [
            ...prev,
            {
                id: `f-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                column: defaultColumn,
                operator: 'EQ',
                rawValue: '',
                enabled: true,
            },
        ])
    }

    const handleSave = useCallback(
        async (dryRun = false) => {
            if (!ready || !dirty || saving || dryRunPending) return
            setError('')
            setNotice('')
            let payload: ReturnType<typeof buildTableApplyPayload>
            try {
                payload = buildTableApplyPayload({
                    dbSessionId: sessionId,
                    database: tab.database,
                    table: tab.table,
                    draft: tab.draft,
                    structureColumns: structure?.columns,
                    dryRun,
                })
            } catch (err: unknown) {
                setError(err instanceof Error ? err.message : '构建提交变更失败')
                return
            }

            if (dryRun) {
                setDryRunPending(true)
                try {
                    const response = await applyTableMutations(payload)
                    if (response.code === '0000' && response.data) {
                        setDryRunResult(response.data)
                    } else {
                        setError(response.info || '预览 SQL 失败')
                    }
                } catch (err: unknown) {
                    setError(err instanceof Error ? err.message : '预览 SQL 失败')
                } finally {
                    setDryRunPending(false)
                }
                return
            }

            setSaving(true)
            try {
                const response = await applyTableMutations(payload)
                if (response.code === '0000' && response.data) {
                    const res = response.data
                    store().discardTableDraft(sessionId, tab.id)
                    store().bumpTableRefresh(sessionId, tab.id)
                    setEditingCell(null)
                    setNotice(
                        `已保存：新增 ${res.insertedRows} 行、更新 ${res.updatedRows} 行、删除 ${res.deletedRows} 行（${res.executionMillis} ms）`,
                    )
                } else {
                    setError(response.info || '保存修改失败')
                }
            } catch (err: unknown) {
                setError(err instanceof Error ? err.message : '保存修改失败')
            } finally {
                setSaving(false)
            }
        },
        [ready, dirty, saving, dryRunPending, sessionId, tab.database, tab.table, tab.draft, tab.id, structure?.columns, store],
    )

    const commitActiveEditor = () => {
        if (!editingCell) return
        const nextVal = editingCell.isNull ? null : editingCell.draftText
        if (editingCell.kind === 'existing') {
            store().stageExistingCell(
                sessionId,
                tab.id,
                editingCell.primaryKey,
                editingCell.pkKey,
                editingCell.columnName,
                editingCell.originalValue,
                nextVal,
            )
        } else {
            store().stageInsertCell(
                sessionId,
                tab.id,
                editingCell.localId,
                editingCell.columnName,
                nextVal,
            )
        }
        setEditingCell(null)
    }

    const handleInsertRow = () => {
        if (!editable) return
        insertCounter.current += 1
        const localId = `ins-${Date.now()}-${insertCounter.current}`
        store().addInsertRow(sessionId, tab.id, localId)
        setNotice('')
    }

    const handleDeleteSelected = () => {
        if (!editable) return
        for (const localId of selectedInserts) {
            store().removeInsertRow(sessionId, tab.id, localId)
        }
        for (const [pkKey, pk] of Object.entries(selectedRows)) {
            store().toggleDeleteRow(sessionId, tab.id, pk, pkKey)
        }
        setSelectedInserts(new Set())
        setSelectedRows({})
    }

    const selectedCount = Object.keys(selectedRows).length + selectedInserts.size
    const sortByColumn = useMemo(() => {
        const map = new Map<string, { direction: 'ASC' | 'DESC'; order: number }>()
        tab.sorts.forEach((s, index) => {
            map.set(s.column, { direction: s.direction, order: index + 1 })
        })
        return map
    }, [tab.sorts])

    return (
        <div
            className="db-table-data-view"
            onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
                    event.preventDefault()
                    if (dirty) void handleSave(false)
                }
            }}
        >
            <div className="db-table-toolbar">
                <div className="db-quick-search">
                    <Search size={13} className="db-quick-search-icon" />
                    <input
                        type="search"
                        value={quickSearchInput}
                        onChange={(event) => setQuickSearchInput(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault()
                                applyQuickSearch()
                            }
                        }}
                        placeholder="跨列快速搜索…（Enter 执行）"
                        aria-label="表内快速搜索"
                    />
                    {quickSearchInput && (
                        <button
                            type="button"
                            className="icon-btn"
                            title="清空快速搜索"
                            aria-label="清空快速搜索"
                            onClick={() => {
                                setQuickSearchInput('')
                                if (tab.quickSearch !== '') {
                                    guardDirty('清空搜索将放弃当前未保存修改，是否继续？', () => {
                                        store().discardTableDraft(sessionId, tab.id)
                                        store().updateTableQuery(sessionId, tab.id, {
                                            quickSearch: '',
                                            page: 1,
                                        })
                                    })
                                }
                            }}
                        >
                            <X size={12} />
                        </button>
                    )}
                </div>

                <button
                    type="button"
                    className={`btn${filterOpen || tab.filters.length > 0 ? ' active-ctl' : ''}`}
                    onClick={() => {
                        if (!filterOpen && filterDrafts.length === 0) addEmptyFilter()
                        else setFilterOpen((v) => !v)
                    }}
                >
                    <Filter size={13} />
                    筛选{tab.filters.filter((f) => f.enabled).length > 0 ? ` (${tab.filters.filter((f) => f.enabled).length})` : ''}
                </button>

                <button
                    type="button"
                    className="btn"
                    disabled={!ready || loading}
                    onClick={() =>
                        guardDirty('刷新表数据将放弃当前未保存修改，是否继续？', () => {
                            store().discardTableDraft(sessionId, tab.id)
                            store().bumpTableRefresh(sessionId, tab.id)
                        })
                    }
                >
                    <RefreshCw size={13} className={loading ? 'spin' : undefined} />
                    刷新
                </button>

                <div className="db-toolbar-spacer" />

                {editable && (
                    <div className="db-mutation-actions">
                        <button
                            type="button"
                            className="btn"
                            disabled={!ready || saving}
                            onClick={handleInsertRow}
                        >
                            <Plus size={13} />
                            新增行
                        </button>
                        <button
                            type="button"
                            className="btn"
                            disabled={!ready || saving || selectedCount === 0}
                            onClick={handleDeleteSelected}
                        >
                            <Trash2 size={13} />
                            删除/还原选中 ({selectedCount})
                        </button>
                        <button
                            type="button"
                            className="btn"
                            disabled={!ready || !dirty || saving || dryRunPending}
                            onClick={() => void handleSave(true)}
                        >
                            <Eye size={13} />
                            {dryRunPending ? '预览中…' : '预览 SQL'}
                        </button>
                        <button
                            type="button"
                            className="btn"
                            disabled={!dirty || saving}
                            onClick={() => {
                                store().discardTableDraft(sessionId, tab.id)
                                setEditingCell(null)
                                setNotice('已放弃所有未保存的修改')
                            }}
                        >
                            <RotateCcw size={13} />
                            放弃 ({dirtyCount})
                        </button>
                        <button
                            type="button"
                            className="btn btn-primary"
                            disabled={!ready || !dirty || saving}
                            onClick={() => void handleSave(false)}
                            title="保存全部暂存修改（⌘/Ctrl+S）"
                        >
                            <Save size={13} />
                            {saving ? '保存中…' : `保存 (${dirtyCount})`}
                        </button>
                    </div>
                )}
            </div>

            {filterOpen && (
                <div className="db-filter-bar">
                    <div className="db-filter-rows">
                        {filterDrafts.map((filterRow) => {
                            const meta = FILTER_OPERATOR_META[filterRow.operator]
                            return (
                                <div className="db-filter-row" key={filterRow.id}>
                                    <input
                                        type="checkbox"
                                        checked={filterRow.enabled}
                                        aria-label="启用此条件"
                                        onChange={(event) =>
                                            setFilterDrafts((prev) =>
                                                prev.map((item) =>
                                                    item.id === filterRow.id
                                                        ? { ...item, enabled: event.target.checked }
                                                        : item,
                                                ),
                                            )
                                        }
                                    />
                                    <select
                                        value={filterRow.column}
                                        aria-label="筛选字段"
                                        onChange={(event) =>
                                            setFilterDrafts((prev) =>
                                                prev.map((item) =>
                                                    item.id === filterRow.id
                                                        ? { ...item, column: event.target.value }
                                                        : item,
                                                ),
                                            )
                                        }
                                    >
                                        {columns.map((col) => (
                                            <option key={col.label} value={col.label}>
                                                {col.label}
                                            </option>
                                        ))}
                                    </select>
                                    <select
                                        value={filterRow.operator}
                                        aria-label="筛选操作符"
                                        onChange={(event) =>
                                            setFilterDrafts((prev) =>
                                                prev.map((item) =>
                                                    item.id === filterRow.id
                                                        ? {
                                                              ...item,
                                                              operator: event.target
                                                                  .value as DbTableFilterDraft['operator'],
                                                          }
                                                        : item,
                                                ),
                                            )
                                        }
                                    >
                                        {FILTER_OPERATOR_OPTIONS.map((op) => (
                                            <option key={op.value} value={op.value}>
                                                {op.label}
                                            </option>
                                        ))}
                                    </select>
                                    {meta.requiresValue && (
                                        <input
                                            type="text"
                                            value={filterRow.rawValue}
                                            placeholder={
                                                meta.isMultiValue
                                                    ? '输入多个值，用英文逗号分隔'
                                                    : '输入值（LIKE 支持 % 通配）'
                                            }
                                            aria-label="筛选值"
                                            onChange={(event) =>
                                                setFilterDrafts((prev) =>
                                                    prev.map((item) =>
                                                        item.id === filterRow.id
                                                            ? {
                                                                  ...item,
                                                                  rawValue: event.target.value,
                                                              }
                                                            : item,
                                                    ),
                                                )
                                            }
                                            onKeyDown={(event) => {
                                                if (event.key === 'Enter') {
                                                    event.preventDefault()
                                                    applyFilters()
                                                }
                                            }}
                                        />
                                    )}
                                    <button
                                        type="button"
                                        className="icon-btn"
                                        title="移除条件"
                                        aria-label="移除条件"
                                        onClick={() =>
                                            setFilterDrafts((prev) =>
                                                prev.filter((item) => item.id !== filterRow.id),
                                            )
                                        }
                                    >
                                        <X size={13} />
                                    </button>
                                </div>
                            )
                        })}
                    </div>
                    <div className="db-filter-actions">
                        <button type="button" className="btn" onClick={addEmptyFilter}>
                            <Plus size={12} />
                            添加条件
                        </button>
                        <button type="button" className="btn btn-primary" onClick={applyFilters}>
                            应用筛选
                        </button>
                        <button type="button" className="btn" onClick={resetFilters}>
                            清空
                        </button>
                        {filterError && (
                            <span className="db-filter-error" role="alert">
                                {filterError}
                            </span>
                        )}
                    </div>
                </div>
            )}

            {error && (
                <p className="db-message" role="alert">
                    {error}
                </p>
            )}
            {notice && !error && (
                <p className="db-message db-notice-ok" role="status">
                    {notice}
                </p>
            )}

            <div className="db-grid-scroll">
                <table className="db-grid db-data-grid">
                    <thead>
                        <tr>
                            <th className="db-row-check-col">
                                <span>#</span>
                            </th>
                            {columns.map((column) => {
                                const sortInfo = sortByColumn.get(column.label)
                                const isPk = pkSet.has(column.label)
                                return (
                                    <th key={column.label}>
                                        <button
                                            type="button"
                                            className="db-col-sort-btn"
                                            title="点击排序；Shift+点击多列排序"
                                            onClick={(event) => {
                                                const nextSorts = cycleColumnSort(
                                                    tab.sorts,
                                                    column.label,
                                                    event.shiftKey,
                                                )
                                                guardDirty(
                                                    '更改排序将放弃当前未保存修改，是否继续？',
                                                    () => {
                                                        store().discardTableDraft(sessionId, tab.id)
                                                        store().updateTableQuery(sessionId, tab.id, {
                                                            sorts: nextSorts,
                                                            page: 1,
                                                        })
                                                    },
                                                )
                                            }}
                                        >
                                            <span className="db-col-title-line">
                                                {isPk && (
                                                    <KeyRound size={11} className="db-pk-icon" />
                                                )}
                                                <span>{column.label}</span>
                                                {sortInfo && (
                                                    <span className="db-sort-badge">
                                                        {sortInfo.direction === 'ASC' ? (
                                                            <ArrowUp size={11} />
                                                        ) : (
                                                            <ArrowDown size={11} />
                                                        )}
                                                        {tab.sorts.length > 1 && sortInfo.order}
                                                    </span>
                                                )}
                                            </span>
                                            <small>{column.typeName}</small>
                                        </button>
                                    </th>
                                )
                            })}
                        </tr>
                    </thead>
                    <tbody>
                        {tab.draft.inserts.map((insertRow) => {
                            const checked = selectedInserts.has(insertRow.localId)
                            return (
                                <tr key={insertRow.localId} className="db-row-insert">
                                    <td className="db-row-check-col">
                                        <input
                                            type="checkbox"
                                            checked={checked}
                                            aria-label="选择新增行"
                                            onChange={(event) =>
                                                setSelectedInserts((prev) => {
                                                    const next = new Set(prev)
                                                    if (event.target.checked)
                                                        next.add(insertRow.localId)
                                                    else next.delete(insertRow.localId)
                                                    return next
                                                })
                                            }
                                        />
                                        <button
                                            type="button"
                                            className="icon-btn"
                                            title="删除此未保存行"
                                            aria-label="删除未保存新增行"
                                            onClick={() =>
                                                store().removeInsertRow(
                                                    sessionId,
                                                    tab.id,
                                                    insertRow.localId,
                                                )
                                            }
                                        >
                                            <X size={11} />
                                        </button>
                                    </td>
                                    {columns.map((column) => {
                                        const colMeta = columnDetailMap.get(column.label)
                                        const isGenerated = Boolean(colMeta?.generated)
                                        const touched = Object.prototype.hasOwnProperty.call(
                                            insertRow.values,
                                            column.label,
                                        )
                                        const val = touched ? insertRow.values[column.label] : null
                                        const isEditing =
                                            editingCell?.kind === 'insert' &&
                                            editingCell.localId === insertRow.localId &&
                                            editingCell.columnName === column.label

                                        const placeholder = colMeta?.autoIncrement
                                            ? 'AUTO'
                                            : colMeta?.defaultValue !== null &&
                                                colMeta?.defaultValue !== undefined
                                              ? `DEFAULT: ${colMeta.defaultValue}`
                                              : colMeta?.nullable
                                                ? 'NULL'
                                                : '必填'

                                        return (
                                            <td
                                                key={column.label}
                                                className={touched ? 'db-cell-dirty' : undefined}
                                            >
                                                {isEditing ? (
                                                    <div className="db-cell-editor">
                                                        <input
                                                            autoFocus
                                                            type="text"
                                                            disabled={editingCell.isNull}
                                                            value={
                                                                editingCell.isNull
                                                                    ? ''
                                                                    : editingCell.draftText
                                                            }
                                                            placeholder={
                                                                editingCell.isNull
                                                                    ? 'NULL'
                                                                    : undefined
                                                            }
                                                            onChange={(event) =>
                                                                setEditingCell((prev) =>
                                                                    prev
                                                                        ? {
                                                                              ...prev,
                                                                              draftText:
                                                                                  event.target
                                                                                      .value,
                                                                              isNull: false,
                                                                          }
                                                                        : null,
                                                                )
                                                            }
                                                            onKeyDown={(event) => {
                                                                if (event.key === 'Enter') {
                                                                    event.preventDefault()
                                                                    commitActiveEditor()
                                                                } else if (event.key === 'Escape') {
                                                                    event.preventDefault()
                                                                    setEditingCell(null)
                                                                }
                                                            }}
                                                            onBlur={commitActiveEditor}
                                                        />
                                                        <button
                                                            type="button"
                                                            className={`db-null-pill${editingCell.isNull ? ' active' : ''}`}
                                                            onMouseDown={(event) =>
                                                                event.preventDefault()
                                                            }
                                                            onClick={() =>
                                                                setEditingCell((prev) =>
                                                                    prev
                                                                        ? {
                                                                              ...prev,
                                                                              isNull: !prev.isNull,
                                                                          }
                                                                        : null,
                                                                )
                                                            }
                                                        >
                                                            NULL
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        className={`db-cell${!touched || val === null ? ' db-null' : ''}`}
                                                        disabled={isGenerated}
                                                        title={
                                                            isGenerated
                                                                ? '生成列不可写入'
                                                                : '双击或回车编辑'
                                                        }
                                                        onDoubleClick={() => {
                                                            if (isGenerated) return
                                                            setEditingCell({
                                                                kind: 'insert',
                                                                localId: insertRow.localId,
                                                                columnName: column.label,
                                                                draftText: touched
                                                                    ? (val ?? '')
                                                                    : '',
                                                                isNull: touched && val === null,
                                                            })
                                                        }}
                                                    >
                                                        {isGenerated
                                                            ? '(生成列)'
                                                            : !touched
                                                              ? placeholder
                                                              : val === null
                                                                ? 'NULL'
                                                                : val}
                                                    </button>
                                                )}
                                            </td>
                                        )
                                    })}
                                </tr>
                            )
                        })}

                        {(pageData?.rows ?? []).map((row, rowIndex) => {
                            const pk = extractPrimaryKey(columns, row, primaryKeyColumns)
                            const pkKey = pk
                                ? serializePrimaryKey(pk, primaryKeyColumns)
                                : null
                            const markedDeleted = isRowMarkedDeleted(tab.draft, pkKey)
                            const selected = Boolean(pkKey && selectedRows[pkKey])

                            return (
                                <tr
                                    key={pkKey ?? `row-${rowIndex}`}
                                    className={markedDeleted ? 'db-row-deleted' : undefined}
                                >
                                    <td className="db-row-check-col">
                                        {editable && pk && pkKey ? (
                                            <>
                                                <input
                                                    type="checkbox"
                                                    checked={selected}
                                                    aria-label={`选择第 ${rowIndex + 1} 行`}
                                                    onChange={(event) => {
                                                        setSelectedRows((prev) => {
                                                            const next = { ...prev }
                                                            if (event.target.checked)
                                                                next[pkKey] = pk
                                                            else delete next[pkKey]
                                                            return next
                                                        })
                                                    }}
                                                />
                                                {markedDeleted && (
                                                    <button
                                                        type="button"
                                                        className="icon-btn"
                                                        title="取消删除"
                                                        aria-label="取消删除该行"
                                                        onClick={() =>
                                                            store().toggleDeleteRow(
                                                                sessionId,
                                                                tab.id,
                                                                pk,
                                                                pkKey,
                                                            )
                                                        }
                                                    >
                                                        <Undo2 size={11} />
                                                    </button>
                                                )}
                                            </>
                                        ) : (
                                            <span className="db-row-num">
                                                {(tab.page - 1) * tab.pageSize + rowIndex + 1}
                                            </span>
                                        )}
                                    </td>
                                    {columns.map((column, colIndex) => {
                                        const originalValue =
                                            colIndex < row.length ? row[colIndex] : null
                                        const effectiveValue = getEffectiveCellValue(
                                            tab.draft,
                                            pkKey,
                                            column.label,
                                            originalValue,
                                        )
                                        const cellDirty = isCellDirty(
                                            tab.draft,
                                            pkKey,
                                            column.label,
                                        )
                                        const colMeta = columnDetailMap.get(column.label)
                                        const cellEditable =
                                            editable &&
                                            Boolean(pk && pkKey) &&
                                            !markedDeleted &&
                                            !colMeta?.generated

                                        const isEditing =
                                            editingCell?.kind === 'existing' &&
                                            editingCell.pkKey === pkKey &&
                                            editingCell.columnName === column.label

                                        const cellKey = `${rowIndex}:${colIndex}`
                                        const isLong =
                                            effectiveValue !== null &&
                                            (effectiveValue.length > 80 ||
                                                effectiveValue.includes('\n'))

                                        return (
                                            <td
                                                key={column.label}
                                                className={cellDirty ? 'db-cell-dirty' : undefined}
                                            >
                                                {isEditing ? (
                                                    <div className="db-cell-editor">
                                                        <input
                                                            autoFocus
                                                            type="text"
                                                            disabled={editingCell.isNull}
                                                            value={
                                                                editingCell.isNull
                                                                    ? ''
                                                                    : editingCell.draftText
                                                            }
                                                            placeholder={
                                                                editingCell.isNull
                                                                    ? 'NULL'
                                                                    : undefined
                                                            }
                                                            onChange={(event) =>
                                                                setEditingCell((prev) =>
                                                                    prev
                                                                        ? {
                                                                              ...prev,
                                                                              draftText:
                                                                                  event.target
                                                                                      .value,
                                                                              isNull: false,
                                                                          }
                                                                        : null,
                                                                )
                                                            }
                                                            onKeyDown={(event) => {
                                                                if (event.key === 'Enter') {
                                                                    event.preventDefault()
                                                                    commitActiveEditor()
                                                                } else if (event.key === 'Escape') {
                                                                    event.preventDefault()
                                                                    setEditingCell(null)
                                                                }
                                                            }}
                                                            onBlur={commitActiveEditor}
                                                        />
                                                        <button
                                                            type="button"
                                                            className={`db-null-pill${editingCell.isNull ? ' active' : ''}`}
                                                            onMouseDown={(event) =>
                                                                event.preventDefault()
                                                            }
                                                            onClick={() =>
                                                                setEditingCell((prev) =>
                                                                    prev
                                                                        ? {
                                                                              ...prev,
                                                                              isNull: !prev.isNull,
                                                                          }
                                                                        : null,
                                                                )
                                                            }
                                                        >
                                                            NULL
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="icon-btn"
                                                            title="在弹窗中编辑"
                                                            aria-label="展开大文本编辑"
                                                            onMouseDown={(event) =>
                                                                event.preventDefault()
                                                            }
                                                            onClick={() => {
                                                                setDetailModal({
                                                                    columnName: column.label,
                                                                    value: editingCell.isNull
                                                                        ? null
                                                                        : editingCell.draftText,
                                                                    editable: true,
                                                                    mode: {
                                                                        kind: 'existing',
                                                                        pkKey: editingCell.pkKey,
                                                                        primaryKey:
                                                                            editingCell.primaryKey,
                                                                        originalValue:
                                                                            editingCell.originalValue,
                                                                    },
                                                                })
                                                                setDetailText(editingCell.draftText)
                                                                setDetailIsNull(editingCell.isNull)
                                                                setEditingCell(null)
                                                            }}
                                                        >
                                                            <Maximize2 size={11} />
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <div className="db-cell-wrap">
                                                        <button
                                                            type="button"
                                                            className={`db-cell${effectiveValue === null ? ' db-null' : ''}`}
                                                            title={
                                                                cellEditable
                                                                    ? '双击编辑 · 单击复制'
                                                                    : readOnlyReason
                                                                      ? `只读 (${readOnlyReason}) · 单击复制`
                                                                      : '单击复制'
                                                            }
                                                            onClick={() => {
                                                                if (effectiveValue !== null) {
                                                                    void navigator.clipboard
                                                                        .writeText(effectiveValue)
                                                                        .then(() => {
                                                                            setCopiedCellKey(cellKey)
                                                                            setTimeout(
                                                                                () =>
                                                                                    setCopiedCellKey(
                                                                                        (cur) =>
                                                                                            cur ===
                                                                                            cellKey
                                                                                                ? null
                                                                                                : cur,
                                                                                    ),
                                                                                1200,
                                                                            )
                                                                        })
                                                                }
                                                            }}
                                                            onDoubleClick={() => {
                                                                if (!cellEditable || !pk || !pkKey) {
                                                                    if (effectiveValue !== null) {
                                                                        setDetailModal({
                                                                            columnName: column.label,
                                                                            value: effectiveValue,
                                                                            editable: false,
                                                                            mode: { kind: 'readonly' },
                                                                        })
                                                                        setDetailText(effectiveValue)
                                                                        setDetailIsNull(false)
                                                                    }
                                                                    return
                                                                }
                                                                if (isLong) {
                                                                    setDetailModal({
                                                                        columnName: column.label,
                                                                        value: effectiveValue,
                                                                        editable: true,
                                                                        mode: {
                                                                            kind: 'existing',
                                                                            pkKey,
                                                                            primaryKey: pk,
                                                                            originalValue,
                                                                        },
                                                                    })
                                                                    setDetailText(
                                                                        effectiveValue ?? '',
                                                                    )
                                                                    setDetailIsNull(
                                                                        effectiveValue === null,
                                                                    )
                                                                    return
                                                                }
                                                                setEditingCell({
                                                                    kind: 'existing',
                                                                    pkKey,
                                                                    primaryKey: pk,
                                                                    columnName: column.label,
                                                                    originalValue,
                                                                    draftText:
                                                                        effectiveValue ?? '',
                                                                    isNull: effectiveValue === null,
                                                                })
                                                            }}
                                                        >
                                                            {copiedCellKey === cellKey
                                                                ? '已复制'
                                                                : effectiveValue === null
                                                                  ? 'NULL'
                                                                  : effectiveValue}
                                                        </button>
                                                        {isLong && (
                                                            <button
                                                                type="button"
                                                                className="icon-btn db-cell-expand-btn"
                                                                title="查看完整内容"
                                                                aria-label="查看完整内容"
                                                                onClick={() => {
                                                                    setDetailModal({
                                                                        columnName: column.label,
                                                                        value: effectiveValue,
                                                                        editable: cellEditable,
                                                                        mode:
                                                                            cellEditable &&
                                                                            pk &&
                                                                            pkKey
                                                                                ? {
                                                                                      kind: 'existing',
                                                                                      pkKey,
                                                                                      primaryKey:
                                                                                          pk,
                                                                                      originalValue,
                                                                                  }
                                                                                : {
                                                                                      kind: 'readonly',
                                                                                  },
                                                                    })
                                                                    setDetailText(
                                                                        effectiveValue ?? '',
                                                                    )
                                                                    setDetailIsNull(
                                                                        effectiveValue === null,
                                                                    )
                                                                }}
                                                            >
                                                                <Maximize2 size={11} />
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                        )
                                    })}
                                </tr>
                            )
                        })}

                        {!loading &&
                            tab.draft.inserts.length === 0 &&
                            (pageData?.rows.length ?? 0) === 0 && (
                                <tr>
                                    <td
                                        colSpan={Math.max(1, columns.length + 1)}
                                        className="db-empty-cell"
                                    >
                                        {tab.filters.length > 0 || tab.quickSearch
                                            ? '当前筛选条件下没有匹配记录'
                                            : '暂无数据行'}
                                    </td>
                                </tr>
                            )}
                    </tbody>
                </table>
            </div>

            <div className="db-table-footer">
                <div className="db-pagination-controls">
                    <button
                        type="button"
                        className="btn"
                        disabled={!ready || loading || tab.page <= 1}
                        onClick={() =>
                            guardDirty('切换分页将放弃当前未保存修改，是否继续？', () => {
                                store().discardTableDraft(sessionId, tab.id)
                                store().updateTableQuery(sessionId, tab.id, {
                                    page: Math.max(1, tab.page - 1),
                                })
                            })
                        }
                    >
                        <ChevronLeft size={13} />
                        上一页
                    </button>
                    <span>第 {tab.page} 页</span>
                    <button
                        type="button"
                        className="btn"
                        disabled={!ready || loading || !pageData?.hasMore}
                        onClick={() =>
                            guardDirty('切换分页将放弃当前未保存修改，是否继续？', () => {
                                store().discardTableDraft(sessionId, tab.id)
                                store().updateTableQuery(sessionId, tab.id, { page: tab.page + 1 })
                            })
                        }
                    >
                        下一页
                        <ChevronRight size={13} />
                    </button>
                    <select
                        aria-label="每页行数"
                        value={tab.pageSize}
                        onChange={(event) => {
                            const nextSize = Number(event.target.value)
                            guardDirty('更改每页大小将放弃当前未保存修改，是否继续？', () => {
                                store().discardTableDraft(sessionId, tab.id)
                                store().updateTableQuery(sessionId, tab.id, {
                                    pageSize: nextSize,
                                    page: 1,
                                })
                            })
                        }}
                    >
                        <option value={50}>50 行/页</option>
                        <option value={100}>100 行/页</option>
                        <option value={200}>200 行/页</option>
                        <option value={500}>500 行/页</option>
                    </select>
                </div>

                <div className="db-footer-meta">
                    {pageData && (
                        <>
                            <button
                                type="button"
                                className="btn db-count-toggle"
                                title="在估算行数与精确 COUNT(*) 间切换"
                                onClick={() =>
                                    guardDirty('切换统计方式将放弃当前未保存修改，是否继续？', () => {
                                        store().discardTableDraft(sessionId, tab.id)
                                        store().updateTableQuery(sessionId, tab.id, {
                                            countMode:
                                                tab.countMode === 'EXACT' ? 'ESTIMATED' : 'EXACT',
                                        })
                                    })
                                }
                            >
                                {pageData.totalRows !== null
                                    ? pageData.totalRowsExact
                                        ? `共 ${pageData.totalRows} 行（精确）`
                                        : `约 ${pageData.totalRows} 行（估算）`
                                    : '未统计总数'}
                            </button>
                            <span>耗时 {pageData.executionMillis} ms</span>
                            {pageData.truncated && (
                                <span className="db-warn-chip">
                                    结果已截断: {pageData.truncationReasons.join('; ')}
                                </span>
                            )}
                            {pageData.previewSql && (
                                <button
                                    type="button"
                                    className="btn"
                                    onClick={() => setPreviewSqlOpen((v) => !v)}
                                >
                                    <ChevronDown size={12} />
                                    SQL
                                </button>
                            )}
                        </>
                    )}
                </div>
            </div>

            {previewSqlOpen && pageData?.previewSql && (
                <pre className="db-preview-sql">{pageData.previewSql}</pre>
            )}

            {pendingActionConfirm && (
                <div className="modal-overlay">
                    <div
                        className="modal-card"
                        role="alertdialog"
                        aria-modal="true"
                        aria-labelledby="db-dirty-confirm-title"
                    >
                        <div className="modal-header">
                            <strong id="db-dirty-confirm-title">未保存的表修改</strong>
                        </div>
                        <div className="modal-body">
                            <p>{pendingActionConfirm.label}</p>
                        </div>
                        <div className="modal-footer">
                            <button
                                type="button"
                                className="btn"
                                onClick={() => setPendingActionConfirm(null)}
                            >
                                取消
                            </button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => {
                                    const run = pendingActionConfirm.run
                                    setPendingActionConfirm(null)
                                    run()
                                }}
                            >
                                放弃修改并继续
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {dryRunResult && (
                <div className="modal-overlay">
                    <div
                        className="modal-card db-dryrun-modal"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="db-dryrun-title"
                    >
                        <div className="modal-header">
                            <strong id="db-dryrun-title">预览即将执行的 SQL</strong>
                            <button
                                type="button"
                                className="icon-btn"
                                aria-label="关闭"
                                onClick={() => setDryRunResult(null)}
                            >
                                <X size={16} />
                            </button>
                        </div>
                        <div className="modal-body">
                            <p className="db-section-hint">
                                预计新增 {dryRunResult.insertedRows} 行、更新{' '}
                                {dryRunResult.updatedRows} 行、删除 {dryRunResult.deletedRows} 行
                                （Dry-Run 未写入数据库）
                            </p>
                            <pre className="db-dryrun-sql">
                                {dryRunResult.previewSqls.join(';\n\n') || '-- 无可执行语句'}
                            </pre>
                        </div>
                        <div className="modal-footer">
                            <button
                                type="button"
                                className="btn"
                                onClick={() => setDryRunResult(null)}
                            >
                                关闭
                            </button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                disabled={saving}
                                onClick={() => {
                                    setDryRunResult(null)
                                    void handleSave(false)
                                }}
                            >
                                确认并保存
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {detailModal && (
                <div className="modal-overlay">
                    <div
                        className="modal-card db-cell-modal"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="db-cell-modal-title"
                    >
                        <div className="modal-header">
                            <strong id="db-cell-modal-title">
                                {detailModal.columnName}
                                {detailModal.editable ? '（编辑）' : '（只读查看）'}
                            </strong>
                            <button
                                type="button"
                                className="icon-btn"
                                aria-label="关闭"
                                onClick={() => setDetailModal(null)}
                            >
                                <X size={16} />
                            </button>
                        </div>
                        <div className="modal-body">
                            {detailModal.editable && (
                                <label className="db-null-toggle-row">
                                    <input
                                        type="checkbox"
                                        checked={detailIsNull}
                                        onChange={(event) => setDetailIsNull(event.target.checked)}
                                    />
                                    <span>设为 NULL</span>
                                </label>
                            )}
                            <textarea
                                className="db-cell-modal-textarea"
                                readOnly={!detailModal.editable}
                                disabled={detailModal.editable && detailIsNull}
                                value={detailIsNull ? '' : detailText}
                                placeholder={detailIsNull ? 'NULL' : undefined}
                                onChange={(event) => setDetailText(event.target.value)}
                            />
                        </div>
                        <div className="modal-footer">
                            <button
                                type="button"
                                className="btn"
                                onClick={() => {
                                    if (!detailIsNull) {
                                        void navigator.clipboard.writeText(detailText)
                                    }
                                }}
                            >
                                <Copy size={13} />
                                复制
                            </button>
                            <button
                                type="button"
                                className="btn"
                                onClick={() => setDetailModal(null)}
                            >
                                关闭
                            </button>
                            {detailModal.editable && detailModal.mode.kind === 'existing' && (
                                <button
                                    type="button"
                                    className="btn btn-primary"
                                    onClick={() => {
                                        if (detailModal.mode.kind !== 'existing') return
                                        store().stageExistingCell(
                                            sessionId,
                                            tab.id,
                                            detailModal.mode.primaryKey,
                                            detailModal.mode.pkKey,
                                            detailModal.columnName,
                                            detailModal.mode.originalValue,
                                            detailIsNull ? null : detailText,
                                        )
                                        setDetailModal(null)
                                    }}
                                >
                                    暂存修改
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
