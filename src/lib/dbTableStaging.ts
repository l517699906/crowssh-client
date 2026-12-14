import type {
    DbResultColumn,
    DbTableApplyRequest,
    DbTableColumnDetail,
    DbTableRowUpdate,
} from '../types/database'

export const MAX_TABLE_MUTATION_BATCH = 200

export interface DbTablePendingInsertRow {
    localId: string
    values: Record<string, string | null>
}

export interface DbTablePendingUpdate {
    primaryKey: Record<string, string | null>
    changes: Record<string, string | null>
}

export interface TableDirtyDraft {
    inserts: DbTablePendingInsertRow[]
    updatesByPk: Record<string, DbTablePendingUpdate>
    deletesByPk: Record<string, Record<string, string | null>>
}

export function createEmptyDraft(): TableDirtyDraft {
    return {
        inserts: [],
        updatesByPk: {},
        deletesByPk: {},
    }
}

export function extractPrimaryKey(
    columns: Pick<DbResultColumn, 'label'>[],
    row: (string | null)[],
    primaryKeyColumns: string[],
): Record<string, string | null> | null {
    if (primaryKeyColumns.length === 0) return null
    const indexByColumn = new Map<string, number>()
    columns.forEach((col, index) => {
        if (!indexByColumn.has(col.label)) {
            indexByColumn.set(col.label, index)
        }
    })
    const pk: Record<string, string | null> = {}
    for (const pkCol of primaryKeyColumns) {
        const idx = indexByColumn.get(pkCol)
        if (idx === undefined || idx < 0 || idx >= row.length) {
            return null
        }
        pk[pkCol] = row[idx]
    }
    return pk
}

export function serializePrimaryKey(
    primaryKey: Record<string, unknown>,
    primaryKeyColumns: string[],
): string {
    return JSON.stringify(
        primaryKeyColumns.map((column) => [column, primaryKey[column] ?? null]),
    )
}

export function isRowMarkedDeleted(draft: TableDirtyDraft, pkKey: string | null): boolean {
    return Boolean(pkKey && Object.prototype.hasOwnProperty.call(draft.deletesByPk, pkKey))
}

export function isCellDirty(
    draft: TableDirtyDraft,
    pkKey: string | null,
    columnName: string,
): boolean {
    if (!pkKey) return false
    const pending = draft.updatesByPk[pkKey]
    return Boolean(pending && Object.prototype.hasOwnProperty.call(pending.changes, columnName))
}

export function getEffectiveCellValue(
    draft: TableDirtyDraft,
    pkKey: string | null,
    columnName: string,
    originalValue: string | null,
): string | null {
    if (!pkKey) return originalValue
    const pending = draft.updatesByPk[pkKey]
    if (pending && Object.prototype.hasOwnProperty.call(pending.changes, columnName)) {
        return pending.changes[columnName]
    }
    return originalValue
}

export function stageCellEdit(
    draft: TableDirtyDraft,
    primaryKey: Record<string, string | null>,
    pkKey: string,
    columnName: string,
    originalValue: string | null,
    nextValue: string | null,
): TableDirtyDraft {
    const existing = draft.updatesByPk[pkKey]
    const nextChanges = existing ? { ...existing.changes } : {}
    if (nextValue === originalValue) {
        delete nextChanges[columnName]
    } else {
        nextChanges[columnName] = nextValue
    }

    const nextUpdatesByPk = { ...draft.updatesByPk }
    if (Object.keys(nextChanges).length === 0) {
        delete nextUpdatesByPk[pkKey]
    } else {
        nextUpdatesByPk[pkKey] = {
            primaryKey: existing?.primaryKey ?? primaryKey,
            changes: nextChanges,
        }
    }

    return {
        ...draft,
        updatesByPk: nextUpdatesByPk,
    }
}

export function addInsertRow(
    draft: TableDirtyDraft,
    localId: string,
    initialValues: Record<string, string | null> = {},
): TableDirtyDraft {
    return {
        ...draft,
        inserts: [...draft.inserts, { localId, values: { ...initialValues } }],
    }
}

export function stageInsertCell(
    draft: TableDirtyDraft,
    localId: string,
    columnName: string,
    nextValue: string | null,
): TableDirtyDraft {
    return {
        ...draft,
        inserts: draft.inserts.map((row) =>
            row.localId === localId
                ? { ...row, values: { ...row.values, [columnName]: nextValue } }
                : row,
        ),
    }
}

export function clearInsertCell(
    draft: TableDirtyDraft,
    localId: string,
    columnName: string,
): TableDirtyDraft {
    return {
        ...draft,
        inserts: draft.inserts.map((row) => {
            if (row.localId !== localId) return row
            const nextValues = { ...row.values }
            delete nextValues[columnName]
            return { ...row, values: nextValues }
        }),
    }
}

export function removeInsertRow(draft: TableDirtyDraft, localId: string): TableDirtyDraft {
    return {
        ...draft,
        inserts: draft.inserts.filter((row) => row.localId !== localId),
    }
}

export function toggleDeleteRow(
    draft: TableDirtyDraft,
    primaryKey: Record<string, string | null>,
    pkKey: string,
): TableDirtyDraft {
    const nextDeletes = { ...draft.deletesByPk }
    if (Object.prototype.hasOwnProperty.call(nextDeletes, pkKey)) {
        delete nextDeletes[pkKey]
    } else {
        nextDeletes[pkKey] = primaryKey
    }
    return {
        ...draft,
        deletesByPk: nextDeletes,
    }
}

export function countDirtyOperations(draft: TableDirtyDraft): number {
    const activeUpdateCount = Object.keys(draft.updatesByPk).filter(
        (pkKey) => !Object.prototype.hasOwnProperty.call(draft.deletesByPk, pkKey),
    ).length
    return draft.inserts.length + activeUpdateCount + Object.keys(draft.deletesByPk).length
}

export function hasDirtyChanges(draft: TableDirtyDraft): boolean {
    return countDirtyOperations(draft) > 0
}

export function buildTableApplyPayload(options: {
    dbSessionId: string
    database: string
    table: string
    draft: TableDirtyDraft
    structureColumns?: Pick<DbTableColumnDetail, 'name' | 'generated'>[]
    dryRun?: boolean
}): DbTableApplyRequest {
    const generatedColumns = new Set(
        (options.structureColumns ?? []).filter((col) => col.generated).map((col) => col.name),
    )

    const inserts: Record<string, unknown>[] = options.draft.inserts.map((row) => {
        const cleaned: Record<string, unknown> = {}
        for (const [col, val] of Object.entries(row.values)) {
            if (!generatedColumns.has(col)) {
                cleaned[col] = val
            }
        }
        return cleaned
    })

    const updates: DbTableRowUpdate[] = []
    for (const [pkKey, pending] of Object.entries(options.draft.updatesByPk)) {
        if (Object.prototype.hasOwnProperty.call(options.draft.deletesByPk, pkKey)) {
            continue
        }
        const cleanedChanges: Record<string, unknown> = {}
        for (const [col, val] of Object.entries(pending.changes)) {
            if (!generatedColumns.has(col)) {
                cleanedChanges[col] = val
            }
        }
        if (Object.keys(cleanedChanges).length > 0) {
            updates.push({
                primaryKey: pending.primaryKey,
                changes: cleanedChanges,
            })
        }
    }

    const deletes = Object.values(options.draft.deletesByPk)
    const totalOperations = inserts.length + updates.length + deletes.length
    if (totalOperations > MAX_TABLE_MUTATION_BATCH) {
        throw new Error(
            `单次最多提交 ${MAX_TABLE_MUTATION_BATCH} 条变更（当前 ${totalOperations} 条），请分批保存`,
        )
    }

    return {
        dbSessionId: options.dbSessionId,
        database: options.database,
        table: options.table,
        inserts,
        updates,
        deletes,
        dryRun: options.dryRun,
    }
}
