import { postWithTimeout } from './request'
import type {
    DbTableApplyRequest,
    DbTableDeleteRequest,
    DbTableInsertRequest,
    DbTableMutationResponse,
    DbTableRowsPage,
    DbTableRowsRequest,
    DbTableUpdateRequest,
} from '../types/database'

const BASE = '/api/v1/db/table'

export const queryTableRows = (request: DbTableRowsRequest, signal?: AbortSignal) =>
    postWithTimeout<DbTableRowsPage>(`${BASE}/rows`, request, 150000, signal)

export const insertTableRows = (request: DbTableInsertRequest) =>
    postWithTimeout<DbTableMutationResponse>(`${BASE}/insert`, request, 60000)

export const updateTableRow = (request: DbTableUpdateRequest) =>
    postWithTimeout<DbTableMutationResponse>(`${BASE}/update`, request, 60000)

export const deleteTableRows = (request: DbTableDeleteRequest) =>
    postWithTimeout<DbTableMutationResponse>(`${BASE}/delete`, request, 60000)

export const applyTableMutations = (request: DbTableApplyRequest) =>
    postWithTimeout<DbTableMutationResponse>(`${BASE}/apply`, request, 90000)
