import { create } from 'zustand'
import type {
    DbSchema,
    DbTableColumnDetail,
    DbTableCountMode,
    DbTableDdl,
    DbTableSortItem,
    DbTableStructure,
} from '../types/database'
import { buildTableTabId, type DbTableFilterDraft } from '../lib/dbTableQuery.js'
import {
    addInsertRow as addDraftInsertRow,
    clearInsertCell as clearDraftInsertCell,
    createEmptyDraft,
    hasDirtyChanges,
    removeInsertRow as removeDraftInsertRow,
    stageCellEdit as stageDraftCellEdit,
    stageInsertCell as stageDraftInsertCell,
    toggleDeleteRow as toggleDraftDeleteRow,
    type TableDirtyDraft,
} from '../lib/dbTableStaging.js'

export type DbTableViewMode = 'data' | 'structure' | 'ddl'
export type DbInnerSubTabId = 'console' | string

export interface DbTableTab {
    id: string
    database: string
    table: string
    activeView: DbTableViewMode
    page: number
    pageSize: number
    countMode: DbTableCountMode
    sorts: DbTableSortItem[]
    filters: DbTableFilterDraft[]
    quickSearch: string
    draft: TableDirtyDraft
    refreshNonce: number
}

export interface DbTableSessionState {
    activeSubTabId: DbInnerSubTabId
    tableTabs: DbTableTab[]
    databases: string[] | null
    includeSystem: boolean
    tablesByDb: Record<string, DbSchema[]>
    structuresByTable: Record<string, DbTableStructure>
    ddlsByTable: Record<string, DbTableDdl>
}

export function createEmptySessionState(): DbTableSessionState {
    return {
        activeSubTabId: 'console',
        tableTabs: [],
        databases: null,
        includeSystem: false,
        tablesByDb: {},
        structuresByTable: {},
        ddlsByTable: {},
    }
}

export function hasSessionDirtyChanges(sessionState?: DbTableSessionState): boolean {
    if (!sessionState) return false
    return sessionState.tableTabs.some((tab) => hasDirtyChanges(tab.draft))
}

function updateSession(
    sessions: Record<string, DbTableSessionState>,
    dbSessionId: string,
    updater: (current: DbTableSessionState) => DbTableSessionState,
): Record<string, DbTableSessionState> {
    const current = sessions[dbSessionId] ?? createEmptySessionState()
    const next = updater(current)
    if (next === current) return sessions
    return { ...sessions, [dbSessionId]: next }
}

function updateTab(
    sessionState: DbTableSessionState,
    tabId: string,
    updater: (tab: DbTableTab) => DbTableTab,
): DbTableSessionState {
    let changed = false
    const nextTabs = sessionState.tableTabs.map((tab) => {
        if (tab.id !== tabId) return tab
        const updated = updater(tab)
        if (updated !== tab) changed = true
        return updated
    })
    return changed ? { ...sessionState, tableTabs: nextTabs } : sessionState
}

export type DbTableQueryPatch = Partial<
    Pick<DbTableTab, 'page' | 'pageSize' | 'countMode' | 'sorts' | 'filters' | 'quickSearch'>
>

interface DbTableWorkspaceStore {
    sessions: Record<string, DbTableSessionState>
    openTableTab: (
        dbSessionId: string,
        database: string,
        table: string,
        view?: DbTableViewMode,
    ) => string
    closeTableTab: (dbSessionId: string, tabId: string) => void
    setActiveSubTab: (dbSessionId: string, subTabId: DbInnerSubTabId) => void
    setTableView: (dbSessionId: string, tabId: string, view: DbTableViewMode) => void
    updateTableQuery: (dbSessionId: string, tabId: string, patch: DbTableQueryPatch) => void
    bumpTableRefresh: (dbSessionId: string, tabId: string) => void
    stageExistingCell: (
        dbSessionId: string,
        tabId: string,
        primaryKey: Record<string, string | null>,
        pkKey: string,
        columnName: string,
        originalValue: string | null,
        nextValue: string | null,
    ) => void
    addInsertRow: (
        dbSessionId: string,
        tabId: string,
        localId: string,
        initialValues?: Record<string, string | null>,
    ) => void
    stageInsertCell: (
        dbSessionId: string,
        tabId: string,
        localId: string,
        columnName: string,
        nextValue: string | null,
    ) => void
    clearInsertCell: (dbSessionId: string, tabId: string, localId: string, columnName: string) => void
    removeInsertRow: (dbSessionId: string, tabId: string, localId: string) => void
    toggleDeleteRow: (
        dbSessionId: string,
        tabId: string,
        primaryKey: Record<string, string | null>,
        pkKey: string,
    ) => void
    discardTableDraft: (dbSessionId: string, tabId: string) => void
    setDatabases: (dbSessionId: string, databases: string[] | null) => void
    setIncludeSystem: (dbSessionId: string, includeSystem: boolean) => void
    setTables: (dbSessionId: string, database: string, tables: DbSchema[]) => void
    setTableStructure: (
        dbSessionId: string,
        database: string,
        table: string,
        structure: DbTableStructure,
    ) => void
    setTableDdl: (dbSessionId: string, database: string, table: string, ddl: DbTableDdl) => void
    invalidateTableCache: (dbSessionId: string, database: string, table: string) => void
    invalidateSessionMetadata: (dbSessionId: string) => void
    clearSession: (dbSessionId: string) => void
    migrateSession: (fromSessionId: string, toSessionId: string) => void
}

export const useDbTableWorkspaceStore = create<DbTableWorkspaceStore>((set) => ({
    sessions: {},

    openTableTab: (dbSessionId, database, table, view) => {
        const tabId = buildTableTabId(database, table)
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) => {
                const existing = sessionState.tableTabs.find((item) => item.id === tabId)
                if (existing) {
                    const nextView = view ?? existing.activeView
                    if (
                        sessionState.activeSubTabId === tabId &&
                        existing.activeView === nextView
                    ) {
                        return sessionState
                    }
                    return {
                        ...sessionState,
                        activeSubTabId: tabId,
                        tableTabs:
                            existing.activeView === nextView
                                ? sessionState.tableTabs
                                : sessionState.tableTabs.map((item) =>
                                      item.id === tabId ? { ...item, activeView: nextView } : item,
                                  ),
                    }
                }
                const nextTab: DbTableTab = {
                    id: tabId,
                    database,
                    table,
                    activeView: view ?? 'data',
                    page: 1,
                    pageSize: 100,
                    countMode: 'ESTIMATED',
                    sorts: [],
                    filters: [],
                    quickSearch: '',
                    draft: createEmptyDraft(),
                    refreshNonce: 0,
                }
                return {
                    ...sessionState,
                    activeSubTabId: tabId,
                    tableTabs: [...sessionState.tableTabs, nextTab],
                }
            }),
        }))
        return tabId
    },

    closeTableTab: (dbSessionId, tabId) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) => {
                const index = sessionState.tableTabs.findIndex((item) => item.id === tabId)
                if (index < 0) return sessionState
                const nextTabs = sessionState.tableTabs.filter((item) => item.id !== tabId)
                let nextActive = sessionState.activeSubTabId
                if (nextActive === tabId) {
                    nextActive = nextTabs[index]?.id ?? nextTabs[index - 1]?.id ?? 'console'
                }
                return {
                    ...sessionState,
                    activeSubTabId: nextActive,
                    tableTabs: nextTabs,
                }
            }),
        })),

    setActiveSubTab: (dbSessionId, subTabId) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) =>
                sessionState.activeSubTabId === subTabId
                    ? sessionState
                    : { ...sessionState, activeSubTabId: subTabId },
            ),
        })),

    setTableView: (dbSessionId, tabId, view) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) =>
                updateTab(sessionState, tabId, (tab) =>
                    tab.activeView === view ? tab : { ...tab, activeView: view },
                ),
            ),
        })),

    updateTableQuery: (dbSessionId, tabId, patch) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) =>
                updateTab(sessionState, tabId, (tab) => ({ ...tab, ...patch })),
            ),
        })),

    bumpTableRefresh: (dbSessionId, tabId) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) =>
                updateTab(sessionState, tabId, (tab) => ({
                    ...tab,
                    refreshNonce: tab.refreshNonce + 1,
                })),
            ),
        })),

    stageExistingCell: (
        dbSessionId,
        tabId,
        primaryKey,
        pkKey,
        columnName,
        originalValue,
        nextValue,
    ) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) =>
                updateTab(sessionState, tabId, (tab) => ({
                    ...tab,
                    draft: stageDraftCellEdit(
                        tab.draft,
                        primaryKey,
                        pkKey,
                        columnName,
                        originalValue,
                        nextValue,
                    ),
                })),
            ),
        })),

    addInsertRow: (dbSessionId, tabId, localId, initialValues) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) =>
                updateTab(sessionState, tabId, (tab) => ({
                    ...tab,
                    draft: addDraftInsertRow(tab.draft, localId, initialValues),
                })),
            ),
        })),

    stageInsertCell: (dbSessionId, tabId, localId, columnName, nextValue) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) =>
                updateTab(sessionState, tabId, (tab) => ({
                    ...tab,
                    draft: stageDraftInsertCell(tab.draft, localId, columnName, nextValue),
                })),
            ),
        })),

    clearInsertCell: (dbSessionId, tabId, localId, columnName) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) =>
                updateTab(sessionState, tabId, (tab) => ({
                    ...tab,
                    draft: clearDraftInsertCell(tab.draft, localId, columnName),
                })),
            ),
        })),

    removeInsertRow: (dbSessionId, tabId, localId) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) =>
                updateTab(sessionState, tabId, (tab) => ({
                    ...tab,
                    draft: removeDraftInsertRow(tab.draft, localId),
                })),
            ),
        })),

    toggleDeleteRow: (dbSessionId, tabId, primaryKey, pkKey) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) =>
                updateTab(sessionState, tabId, (tab) => ({
                    ...tab,
                    draft: toggleDraftDeleteRow(tab.draft, primaryKey, pkKey),
                })),
            ),
        })),

    discardTableDraft: (dbSessionId, tabId) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) =>
                updateTab(sessionState, tabId, (tab) =>
                    hasDirtyChanges(tab.draft) ? { ...tab, draft: createEmptyDraft() } : tab,
                ),
            ),
        })),

    setDatabases: (dbSessionId, databases) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) => ({
                ...sessionState,
                databases,
            })),
        })),

    setIncludeSystem: (dbSessionId, includeSystem) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) => {
                if (sessionState.includeSystem === includeSystem) return sessionState
                return {
                    ...sessionState,
                    includeSystem,
                    databases: null,
                    tablesByDb: {},
                }
            }),
        })),

    setTables: (dbSessionId, database, tables) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) => ({
                ...sessionState,
                tablesByDb: { ...sessionState.tablesByDb, [database]: tables },
            })),
        })),

    setTableStructure: (dbSessionId, database, table, structure) => {
        const key = buildTableTabId(database, table)
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) => ({
                ...sessionState,
                structuresByTable: { ...sessionState.structuresByTable, [key]: structure },
            })),
        }))
    },

    setTableDdl: (dbSessionId, database, table, ddl) => {
        const key = buildTableTabId(database, table)
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) => ({
                ...sessionState,
                ddlsByTable: { ...sessionState.ddlsByTable, [key]: ddl },
            })),
        }))
    },

    invalidateTableCache: (dbSessionId, database, table) => {
        const key = buildTableTabId(database, table)
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) => {
                const nextStructures = { ...sessionState.structuresByTable }
                const nextDdls = { ...sessionState.ddlsByTable }
                delete nextStructures[key]
                delete nextDdls[key]
                return {
                    ...sessionState,
                    structuresByTable: nextStructures,
                    ddlsByTable: nextDdls,
                }
            }),
        }))
    },

    invalidateSessionMetadata: (dbSessionId) =>
        set((state) => ({
            sessions: updateSession(state.sessions, dbSessionId, (sessionState) => ({
                ...sessionState,
                databases: null,
                tablesByDb: {},
                structuresByTable: {},
                ddlsByTable: {},
            })),
        })),

    clearSession: (dbSessionId) =>
        set((state) => {
            if (!state.sessions[dbSessionId]) return state
            const next = { ...state.sessions }
            delete next[dbSessionId]
            return { sessions: next }
        }),

    migrateSession: (fromSessionId, toSessionId) =>
        set((state) => {
            if (fromSessionId === toSessionId) return state
            const existing = state.sessions[fromSessionId]
            if (!existing) return state
            const next = { ...state.sessions }
            delete next[fromSessionId]
            next[toSessionId] = {
                ...existing,
                databases: null,
                tablesByDb: {},
            }
            return { sessions: next }
        }),
}))

export type { DbTableColumnDetail }
