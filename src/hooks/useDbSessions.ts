import { useCallback, useRef, useState } from 'react'
import * as api from '../api/dbSession'
import { useSqlWorkspaceStore } from '../store/sqlWorkspaceStore'
import { useDbTableWorkspaceStore } from '../store/dbTableWorkspaceStore'
import { useWorkbenchStore } from '../store/workbenchStore'
import { stopConversationStream } from './useChat'
import { useChatStore } from '../store/chatStore'

export function useDbSessions() {
    const pending = useRef(new Map<string, Promise<string | null>>())
    const closing = useRef(new Set<string>())
    const recovering = useRef(new Set<string>())
    const [error, setError] = useState<string | null>(null)
    const [openingIds, setOpeningIds] = useState<string[]>([])

    const openSession = useCallback((connectionId: string): Promise<string | null> => {
        const existing = pending.current.get(connectionId)
        if (existing) return existing
        const task = (async () => {
            setError(null)
            setOpeningIds((ids) => [...ids, connectionId])
            try {
                const response = await api.openSession(connectionId)
                if (response.code !== '0000' || !response.data) {
                    setError(response.info || '数据库工作台打开失败')
                    return null
                }
                const session = response.data
                useSqlWorkspaceStore.getState().open(session)
                useWorkbenchStore.getState().open({ id: session.dbSessionId, kind: 'sql' })
                return session.dbSessionId
            } finally {
                pending.current.delete(connectionId)
                setOpeningIds((ids) => ids.filter((id) => id !== connectionId))
            }
        })()
        pending.current.set(connectionId, task)
        return task
    }, [])

    /** 事务关闭确认由界面完成；失败时保留草稿与标签供用户核查。 */
    const closeSession = useCallback(async (id: string) => {
        if (closing.current.has(id)) return false
        closing.current.add(id)
        const conversationId = useChatStore.getState().runningByTerminal[id]
        if (conversationId) stopConversationStream(conversationId)
        const workspace = useSqlWorkspaceStore.getState().workspaces[id]
        if (workspace?.session.lifecycleStatus === 'CLOSED') {
            useWorkbenchStore.getState().close(id)
            useChatStore.getState().releaseTerminal(id)
            useSqlWorkspaceStore.getState().remove(id)
            useDbTableWorkspaceStore.getState().clearSession(id)
            closing.current.delete(id)
            return true
        }
        if (workspace) useSqlWorkspaceStore.getState().refreshSession({ ...workspace.session, lifecycleStatus: 'CLOSING' })
        try {
            const response = await api.closeSession(id)
            if (response.code !== '0000') {
                useSqlWorkspaceStore.getState().update(id, { error: response.info || '会话关闭未确认，请刷新状态' })
                return false
            }
            if (response.data?.lifecycleStatus === 'CLOSING') {
                useSqlWorkspaceStore.getState().update(id, { error: '数据库资源仍在清理，请刷新状态后关闭标签。' })
                return false
            }
            useWorkbenchStore.getState().close(id)
            useChatStore.getState().releaseTerminal(id)
            useSqlWorkspaceStore.getState().remove(id)
            useDbTableWorkspaceStore.getState().clearSession(id)
            return true
        } finally { closing.current.delete(id) }
    }, [])

    const refresh = useCallback(async () => {
        const response = await api.listSessions()
        if (response.code !== '0000' || !response.data) { setError(response.info); return }
        setError(null)
        const live = new Set(response.data.map((session) => session.dbSessionId))
        const store = useSqlWorkspaceStore.getState()
        for (const session of response.data) store.refreshSession(session)
        for (const workspace of Object.values(store.workspaces)) {
            if (!live.has(workspace.session.dbSessionId)) {
                store.refreshSession({ ...workspace.session, lifecycleStatus: 'CLOSED', consoleLaneStatus: 'CLOSED', aiLaneStatus: 'CLOSED' })
                store.update(workspace.session.dbSessionId, { error: '数据库会话已失效；草稿已保留，请重新打开工作台' })
            }
        }
    }, [])

    const reconnectSession = useCallback(async (id: string) => {
        const store = useSqlWorkspaceStore.getState()
        const old = store.workspaces[id]
        if (!old || recovering.current.has(id) || closing.current.has(id)
            || !['CLOSED', 'BROKEN'].includes(old.session.lifecycleStatus)) return
        if (old.unresolvedExecutionId || old.execution?.state === 'RUNNING') {
            store.update(id, { error: '原会话仍有执行结果未确认，请先核查执行状态，再打开新的工作台。' })
            return
        }
        recovering.current.add(id)
        store.update(id, { error: '正在自动重新连接数据库…' })
        try {
            const response = await api.openSession(old.session.connectionId)
            if (response.code !== '0000' || !response.data) {
                store.update(id, { error: response.info || '重新连接失败，请再次点击重试' })
                return
            }
            let session = response.data
            let notice = '已自动重新连接。原会话的事务和临时状态不会恢复，请重新准备 SQL。'
            if (old.session.currentDatabase && old.session.currentDatabase !== session.currentDatabase) {
                const selected = await api.selectDatabase(session.dbSessionId, old.session.currentDatabase, session.targetContextVersion)
                if (selected.code === '0000' && selected.data) session = selected.data
                else notice += ' 原数据库未能恢复，请重新选择数据库。'
            }
            const current = useSqlWorkspaceStore.getState().workspaces[id]
            const tabs = useWorkbenchStore.getState()
            if (!current || closing.current.has(id) || !tabs.tabs.some((tab) => tab.id === id)) {
                void api.closeSession(session.dbSessionId)
                return
            }
            store.open(session, current.sql)
            store.update(session.dbSessionId, { editorHeight: current.editorHeight, execution: current.execution, error: notice })
            useWorkbenchStore.setState({
                tabs: tabs.tabs.map((tab) => tab.id === id ? { ...tab, id: session.dbSessionId } : tab),
                activeId: tabs.activeId === id ? session.dbSessionId : tabs.activeId,
            })
            useChatStore.getState().releaseTerminal(id)
            useDbTableWorkspaceStore.getState().migrateSession(id, session.dbSessionId)
            store.remove(id)
        } finally { recovering.current.delete(id) }
    }, [])

    return { openingIds, error, openSession, closeSession, refresh, reconnectSession }
}
