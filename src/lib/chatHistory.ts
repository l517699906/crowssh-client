import type { ChatModelSelection, ChatTurn, Conversation, TranscriptItem } from "../types";
import { useChatStore } from "../store/chatStore";
import { conversationForHistory } from './chatHistoryPolicy';

const DATABASE_NAME = "crowssh-chat-history";
const DATABASE_VERSION = 1;
const CONVERSATION_STORE = "conversations";
const SCHEMA_VERSION = 1;
const SAVE_DELAY_MS = 600;

interface StoredConversation extends Conversation {
  schemaVersion: number;
}

let initializePromise: Promise<void> | null = null;
let databasePromise: Promise<IDBDatabase | null> | null = null;
let persistenceStarted = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const dirtyConversationIds = new Set<string>();

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(CONVERSATION_STORE)) {
        const store = database.createObjectStore(CONVERSATION_STORE, { keyPath: "id" });
        store.createIndex("serverId", "serverId", { unique: false });
        store.createIndex("updatedAt", "updatedAt", { unique: false });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        databasePromise = null;
      };
      db.onclose = () => {
        databasePromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      databasePromise = null;
      reject(request.error ?? new Error("无法打开聊天历史数据库"));
    };
  });
  return databasePromise;
}

function isTranscriptItem(value: unknown): value is TranscriptItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<TranscriptItem>;
  return typeof item.id === "string" && typeof item.type === "string";
}

function normalizeTurn(turn: ChatTurn): ChatTurn {
  if (turn.status !== "running") return turn;
  const completedAt = Date.now();
  const interruptedItem: TranscriptItem = {
    id: `${turn.id}:interrupted`,
    type: "error",
    content: "上次处理已中断",
    createdAt: completedAt,
  };
  return {
    ...turn,
    status: "error",
    statusText: "处理已中断",
    completedAt,
    items: [
      ...turn.items.map((item) =>
        item.type === "status" && item.status === "running"
          ? { ...item, status: "error" as const, content: "处理已中断" }
          : item,
      ),
      interruptedItem,
    ],
  };
}

function parseModelSelection(value: unknown): ChatModelSelection | undefined {
  if (!value || typeof value !== "object") return undefined;
  const selection = value as Partial<ChatModelSelection>;
  if (
    typeof selection.profileId !== "string"
    || !selection.profileId
    || typeof selection.model !== "string"
    || !selection.model.trim()
    || selection.model.length > 200
  ) {
    return undefined;
  }
  return { profileId: selection.profileId, model: selection.model.trim() };
}

function parseConversation(value: unknown): Conversation | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<StoredConversation>;
  if (
    item.schemaVersion !== SCHEMA_VERSION
    || typeof item.id !== "string"
    || typeof item.title !== "string"
    || typeof item.agentId !== "string"
    || typeof item.serverId !== "string"
    || typeof item.serverLabel !== "string"
    || typeof item.createdAt !== "number"
    || !Array.isArray(item.turns)
  ) {
    return null;
  }
  const turns = item.turns.filter(
    (turn): turn is ChatTurn =>
      Boolean(turn)
      && typeof turn === "object"
      && typeof (turn as ChatTurn).id === "string"
      && Array.isArray((turn as ChatTurn).items)
      && (turn as ChatTurn).items.every(isTranscriptItem),
  ).map(normalizeTurn);
  return {
    id: item.id,
    title: item.title,
    agentId: item.agentId,
    serverId: item.serverId,
    serverLabel: item.serverLabel,
    serverSessionId: item.resourceKind === 'DB' ? undefined : item.serverSessionId,
    terminalSessionId: item.resourceKind === 'DB' ? undefined : item.terminalSessionId,
    resourceKind: item.resourceKind === 'DB' ? 'DB' : 'SSH',
    dbConnectionId: item.resourceKind === 'DB' && typeof item.dbConnectionId === 'string' ? item.dbConnectionId : undefined,
    modelSelection: parseModelSelection(item.modelSelection),
    turns,
    createdAt: item.createdAt,
    updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : item.createdAt,
  };
}

async function loadConversations(): Promise<Conversation[]> {
  const database = await openDatabase();
  if (!database) return [];
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(CONVERSATION_STORE, "readonly");
    const request = transaction.objectStore(CONVERSATION_STORE).getAll();
    request.onsuccess = () => {
      const conversations = request.result
        .map(parseConversation)
        .filter((item): item is Conversation => item !== null)
        .map(conversationForHistory)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(conversations);
    };
    request.onerror = () => reject(request.error ?? new Error("无法读取聊天历史"));
    transaction.onerror = () => reject(transaction.error ?? new Error("无法读取聊天历史"));
    transaction.onabort = () => reject(transaction.error ?? new Error("读取聊天历史已中止"));
  });
}

async function saveConversations(conversations: Conversation[], onlyIds?: Set<string>): Promise<void> {
  const targets = onlyIds && onlyIds.size > 0
    ? conversations.filter((conversation) => onlyIds.has(conversation.id))
    : conversations;
  if (targets.length === 0) return;
  const database = await openDatabase();
  if (!database) return;
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(CONVERSATION_STORE, "readwrite");
    const store = transaction.objectStore(CONVERSATION_STORE);
    targets.forEach((conversation) => {
      const record: StoredConversation = {
        ...conversationForHistory(conversation),
        schemaVersion: SCHEMA_VERSION,
      };
      store.put(record);
    });
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("无法保存聊天历史"));
    transaction.onabort = () => reject(transaction.error ?? new Error("保存聊天历史已中止"));
  });
}

function startPersistence(): void {
  if (persistenceStarted) return;
  persistenceStarted = true;
  useChatStore.subscribe((state, previous) => {
    if (!state.hydrated || state.conversations === previous.conversations) return;
    const prevById = new Map(previous.conversations.map((item) => [item.id, item]));
    for (const conv of state.conversations) {
      if (prevById.get(conv.id) !== conv) {
        dirtyConversationIds.add(conv.id);
      }
    }
    if (dirtyConversationIds.size === 0) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const idsToSave = new Set(dirtyConversationIds);
      dirtyConversationIds.clear();
      void saveConversations(useChatStore.getState().conversations, idsToSave).catch(() => {
        idsToSave.forEach((id) => dirtyConversationIds.add(id));
      });
    }, SAVE_DELAY_MS);
  });
}

export function initializeChatHistory(): Promise<void> {
  if (!initializePromise) {
    initializePromise = loadConversations()
      .catch(() => [])
      .then((conversations) => {
        useChatStore.getState().hydrate(conversations);
        startPersistence();
      });
  }
  return initializePromise;
}
