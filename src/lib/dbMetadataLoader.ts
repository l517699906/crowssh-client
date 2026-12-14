import { listDatabases } from '../api/dbMetadata'
import { useDbTableWorkspaceStore } from '../store/dbTableWorkspaceStore'
import { useSqlWorkspaceStore } from '../store/sqlWorkspaceStore'

const inflightDatabases = new Map<string, Promise<string | null>>()

/** 合并同一会话下左侧导航与 SQL 控制台并发触发的库列表查询。 */
export function ensureSessionDatabases(sessionId: string, includeSystem: boolean): Promise<string | null> {
    const key = `${sessionId}:${includeSystem ? 'sys' : 'user'}`
    const existing = inflightDatabases.get(key)
    if (existing) return existing

    const task = listDatabases(sessionId, { includeSystem })
        .then((response) => {
            const sessionStillOpen = Boolean(useSqlWorkspaceStore.getState().workspaces[sessionId])
            if (!sessionStillOpen) return null
            if (response.code === '0000' && response.data) {
                useDbTableWorkspaceStore.getState().setDatabases(sessionId, response.data)
                return null
            }
            const message = response.info || '读取数据库列表失败'
            useSqlWorkspaceStore.getState().update(sessionId, { error: message })
            return message
        })
        .catch((error: unknown) => {
            return error instanceof Error ? error.message : '读取数据库列表失败'
        })
        .finally(() => {
            inflightDatabases.delete(key)
        })

    inflightDatabases.set(key, task)
    return task
}
