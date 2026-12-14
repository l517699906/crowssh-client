import { getWithTimeout, post } from './request'
import type { DbSchema, DbTableDdl, DbTableStructure } from '../types/database'

const BASE = '/api/v1/db/metadata'

export interface ListDatabasesOptions {
    includeSystem?: boolean
    signal?: AbortSignal
}

export function listDatabases(
    dbSessionId: string,
    signalOrOptions?: AbortSignal | ListDatabasesOptions,
) {
    const isSignal = signalOrOptions && 'aborted' in signalOrOptions
    const includeSystem = !isSignal && signalOrOptions?.includeSystem ? 'true' : undefined
    const signal = isSignal ? signalOrOptions : signalOrOptions?.signal
    const params: Record<string, string> = { dbSessionId }
    if (includeSystem) params.includeSystem = includeSystem
    return getWithTimeout<string[]>(`${BASE}/databases`, params, 150000, signal)
}

export const listTables = (dbSessionId: string, database: string, signal?: AbortSignal) =>
    getWithTimeout<DbSchema[]>(`${BASE}/tables`, { dbSessionId, database }, 150000, signal)

export const describeTable = (dbSessionId: string, database: string, table: string, signal?: AbortSignal) =>
    getWithTimeout<DbSchema>(`${BASE}/table`, { dbSessionId, database, table }, 150000, signal)

export const getTableStructure = (
    dbSessionId: string,
    database: string,
    table: string,
    refresh = false,
    signal?: AbortSignal,
) =>
    getWithTimeout<DbTableStructure>(
        `${BASE}/table/structure`,
        { dbSessionId, database, table, ...(refresh ? { refresh: 'true' } : {}) },
        150000,
        signal,
    )

export const getTableDdl = (dbSessionId: string, database: string, table: string, signal?: AbortSignal) =>
    getWithTimeout<DbTableDdl>(`${BASE}/table/ddl`, { dbSessionId, database, table }, 150000, signal)

export const refreshCapabilities = (dbSessionId: string) =>
    post<Record<string, string>>(`${BASE}/refresh_capabilities`, {}, { dbSessionId })
