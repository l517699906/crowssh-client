import type {
    DbTableFilterItem,
    DbTableFilterOperator,
    DbTableSortItem,
} from '../types/database'

export const MAX_IN_FILTER_VALUES = 200

export interface DbTableFilterOperatorOption {
    value: DbTableFilterOperator
    label: string
    requiresValue: boolean
    isMultiValue: boolean
}

export const FILTER_OPERATOR_OPTIONS: DbTableFilterOperatorOption[] = [
    { value: 'EQ', label: '= 等于', requiresValue: true, isMultiValue: false },
    { value: 'NEQ', label: '!= 不等于', requiresValue: true, isMultiValue: false },
    { value: 'LIKE', label: '包含 (LIKE)', requiresValue: true, isMultiValue: false },
    { value: 'NOT_LIKE', label: '不包含', requiresValue: true, isMultiValue: false },
    { value: 'GT', label: '> 大于', requiresValue: true, isMultiValue: false },
    { value: 'GTE', label: '>= 大于等于', requiresValue: true, isMultiValue: false },
    { value: 'LT', label: '< 小于', requiresValue: true, isMultiValue: false },
    { value: 'LTE', label: '<= 小于等于', requiresValue: true, isMultiValue: false },
    { value: 'IN', label: 'IN (逗号分隔)', requiresValue: true, isMultiValue: true },
    { value: 'IS_NULL', label: '为 NULL', requiresValue: false, isMultiValue: false },
    { value: 'IS_NOT_NULL', label: '非 NULL', requiresValue: false, isMultiValue: false },
]

export const FILTER_OPERATOR_META: Record<DbTableFilterOperator, DbTableFilterOperatorOption> =
    Object.fromEntries(
        FILTER_OPERATOR_OPTIONS.map((option) => [option.value, option]),
    ) as Record<DbTableFilterOperator, DbTableFilterOperatorOption>

export interface DbTableFilterDraft {
    id: string
    column: string
    operator: DbTableFilterOperator
    rawValue: string
    enabled: boolean
}

export function buildTableTabId(database: string, table: string): string {
    return `${encodeURIComponent(database)}.${encodeURIComponent(table)}`
}

export function cycleColumnSort(
    sorts: DbTableSortItem[],
    column: string,
    multi = false,
): DbTableSortItem[] {
    const existing = sorts.find((item) => item.column === column)
    if (!existing) {
        return multi
            ? [...sorts, { column, direction: 'ASC' }]
            : [{ column, direction: 'ASC' }]
    }
    if (existing.direction === 'ASC') {
        return multi
            ? sorts.map((item) => (item.column === column ? { column, direction: 'DESC' } : item))
            : [{ column, direction: 'DESC' }]
    }
    return multi ? sorts.filter((item) => item.column !== column) : []
}

export function parseInFilterValues(raw: string): string[] {
    const values = raw
        .split(/[\n,]/)
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
    if (values.length === 0) {
        throw new Error('IN 条件至少需要 1 个非空值')
    }
    if (values.length > MAX_IN_FILTER_VALUES) {
        throw new Error(`IN 条件最多支持 ${MAX_IN_FILTER_VALUES} 个值（当前 ${values.length} 个）`)
    }
    return values
}

export function compileTableFilters(drafts: DbTableFilterDraft[]): DbTableFilterItem[] {
    const compiled: DbTableFilterItem[] = []
    for (const draft of drafts) {
        if (!draft.enabled || !draft.column) continue
        const meta = FILTER_OPERATOR_META[draft.operator]
        if (!meta.requiresValue) {
            compiled.push({ column: draft.column, operator: draft.operator })
            continue
        }
        if (meta.isMultiValue) {
            const values = parseInFilterValues(draft.rawValue)
            compiled.push({ column: draft.column, operator: draft.operator, values })
            continue
        }
        compiled.push({
            column: draft.column,
            operator: draft.operator,
            value: draft.rawValue,
        })
    }
    return compiled
}
