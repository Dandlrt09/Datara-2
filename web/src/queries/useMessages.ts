import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useChatStore } from "../stores/useChatStore";

export interface Message {
  id: number;
  role: string;
  content_text: string;
  code?: string | null;
  artifacts?: unknown[] | null;
  model?: string | null;
  /** LLM token usage (assistant turns; null for user and legacy rows). */
  tokens_in?: number | null;
  tokens_out?: number | null;
  cost_usd?: number | null;
  created_at?: string | null;
}

/** Page size for chat-history keyset pagination. The backend clamps the
 * `limit` query param to 1..200 and defaults to 50 — this matches it. */
export const MESSAGES_PAGE_SIZE = 50;

/** One raw history window exactly as the API returns it: newest-first
 * (created_at DESC, id DESC — keyset-pagination contract). */
type MessageWindow = Message[];

/** Older windows already loaded for a session, each fetched with
 * `before` = the oldest id of the window above it. Keyed by session id so
 * switching chats can never leak another session's history into the view. */
interface OlderWindowsState {
  sessionId: string;
  windows: MessageWindow[];
  /** Set once a fetch at the bottom of the history returns fewer than
   * MESSAGES_PAGE_SIZE messages — nothing older can exist after that. */
  noMoreOlder: boolean;
}

export interface UseMessagesResult {
  /** Merged history oldest→newest, deduplicated by message id. */
  messages: Message[];
  error: Error | null;
  /** F7 (S3): true while the newest window is fetched for the first time.
   * Exposed so the view can say "I am fetching" instead of rendering an
   * empty conversation. Background refetches leave it false. */
  isLoading: boolean;
  /** F7 (T10): the raw newest-window observer fields consumers need to resolve
   * an honest UI state (`queryUiState`): a paused query is pending, not
   * fetching, so it must not read as an empty conversation. */
  isPending: boolean;
  isFetching: boolean;
  fetchStatus: "fetching" | "paused" | "idle";
  /** True while a further `before` fetch may still return messages. */
  hasMore: boolean;
  loadOlder: () => Promise<void>;
  isLoadingOlder: boolean;
  loadOlderError: string | null;
  /** Refreshes the newest window while older windows persist. Called after
   * every terminal SSE event; must never lose or duplicate history. */
  refetch: () => Promise<void>;
}

async function fetchWindow(
  sessionId: string,
  before?: number,
): Promise<Message[]> {
  const cursor = before === undefined ? "" : `&before=${before}`;
  return api.get<Message[]>(
    `/api/sessions/${sessionId}/messages?limit=${MESSAGES_PAGE_SIZE}${cursor}`,
  );
}

/**
 * Merge raw newest-first windows into one oldest→newest list — the order the
 * chat renders. The API returns newest-first and the chat renders
 * oldest→newest, so each window is reversed here (without this reversal the
 * assistant answer rendered ABOVE the user's question after every refetch).
 * Duplicates are dropped by id so boundary overlap between windows can never
 * render a message twice.
 */
function mergeWindows(
  newest: MessageWindow | undefined,
  older: MessageWindow[],
): Message[] {
  const windows = [newest, ...older].filter(
    (w): w is MessageWindow => !!w && w.length > 0,
  );
  const seen = new Set<number>();
  const merged: Message[] = [];
  // Oldest window first; within each window, oldest message first (the raw
  // windows are newest-first, hence the reverse iteration).
  for (let i = windows.length - 1; i >= 0; i--) {
    for (let j = windows[i].length - 1; j >= 0; j--) {
      const message = windows[i][j];
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      merged.push(message);
    }
  }
  return merged;
}

/** The bottom-most (oldest) raw window — the one that decides whether the
 * history may continue below the currently loaded messages. */
function bottomWindow(
  newest: MessageWindow | undefined,
  older: MessageWindow[],
): MessageWindow | undefined {
  const windows = [newest, ...older].filter(
    (w): w is MessageWindow => !!w && w.length > 0,
  );
  return windows.length > 0 ? windows[windows.length - 1] : undefined;
}

export function useMessages(sessionId: string | null): UseMessagesResult {
  const queryClient = useQueryClient();
  const [olderState, setOlderState] = useState<OlderWindowsState | null>(null);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [loadOlderError, setLoadOlderError] = useState<string | null>(null);

  // Newest window of the history (raw, newest-first). This is the only page
  // react-query refetches after a terminal SSE event; older windows live in
  // local state and are never invalidated by it.
  const newestQuery = useQuery({
    queryKey: ["messages", sessionId],
    queryFn: () => {
      if (!sessionId) return Promise.resolve<Message[]>([]);
      return fetchWindow(sessionId);
    },
    enabled: !!sessionId,
  });

  // Older windows only count for the session they were fetched for; on a
  // session switch the derived value is empty immediately (no effect, no
  // stale flash) until loadOlder stores windows for the new session.
  const olderWindows =
    olderState && olderState.sessionId === sessionId ? olderState.windows : [];
  const noMoreOlder =
    !!olderState && olderState.sessionId === sessionId && olderState.noMoreOlder;

  const messages = useMemo(
    () => mergeWindows(newestQuery.data, olderWindows),
    [newestQuery.data, olderWindows],
  );

  // A truncating edit (delete-from + re-ask) invalidates the whole loaded
  // pagination chain: rows already fetched into olderWindows were deleted
  // server-side and the re-asked turn gets HIGHER ids, so they cannot be
  // distinguished locally. On the signal, drop the stale older windows and
  // refetch ONLY the newest window — never this hook's own `refetch()`, which
  // would demote the stale snapshot back into olderWindows and re-create the
  // ghosts. The newest window is the only trustworthy page, and "Cargar
  // mensajes anteriores" reappears from it. The nonce makes a repeated
  // truncation for the same session fire again; the sessionId guard ignores
  // signals for other sessions.
  const historyReset = useChatStore((s) => s.historyReset);
  const historyResetNonce = historyReset?.nonce;
  const historyResetSessionId = historyReset?.sessionId;
  useEffect(() => {
    if (!sessionId || historyResetSessionId !== sessionId) return;
    setOlderState(null);
    setLoadOlderError(null);
    void newestQuery.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyResetNonce, historyResetSessionId, sessionId]);

  // Keyset heuristic: a bottom window that filled the whole page means older
  // messages MAY exist; a shorter batch means the history ends there. A
  // history whose length is an exact multiple of the page size costs one
  // extra click: the confirming fetch returns empty and the button hides.
  const hasMore = (() => {
    if (noMoreOlder) return false;
    const bottom = bottomWindow(newestQuery.data, olderWindows);
    return !!bottom && bottom.length >= MESSAGES_PAGE_SIZE;
  })();

  const loadOlder = useCallback(async () => {
    if (!sessionId || isLoadingOlder) return;
    const bottom = bottomWindow(newestQuery.data, olderWindows);
    // Nothing to load below an already-exhausted or absent history.
    if (!bottom || bottom.length < MESSAGES_PAGE_SIZE) return;
    setIsLoadingOlder(true);
    setLoadOlderError(null);
    // Read the reset nonce imperatively so this callback gains no render
    // dependency. If a truncating edit resets the history while this page is
    // in flight, the batch was fetched with a PRE-truncation cursor and its
    // rows were deleted server-side — writing it into the freshly-cleared
    // older windows would resurrect them as ghosts.
    const resetNonceAtStart = useChatStore.getState().historyReset?.nonce ?? 0;
    try {
      // Keyset cursor: return messages with id < the oldest loaded id.
      const cursor = bottom[bottom.length - 1].id;
      const batch = await fetchWindow(sessionId, cursor);
      // A reset landed while we were fetching: drop the stale page. The
      // `finally` below still clears isLoadingOlder.
      if ((useChatStore.getState().historyReset?.nonce ?? 0) !== resetNonceAtStart) {
        return;
      }
      setOlderState((prev) => {
        const windows =
          prev && prev.sessionId === sessionId ? prev.windows : [];
        return {
          sessionId,
          windows: batch.length > 0 ? [...windows, batch] : windows,
          noMoreOlder: batch.length < MESSAGES_PAGE_SIZE,
        };
      });
    } catch (e) {
      setLoadOlderError(
        e instanceof Error ? e.message : "Failed to load older messages",
      );
    } finally {
      setIsLoadingOlder(false);
    }
  }, [sessionId, isLoadingOlder, newestQuery.data, olderWindows]);

  const refetch = useCallback(async () => {
    // Demote the previous newest window into the older windows BEFORE
    // refetching: a turn appends messages at the top, so the fresh newest-50
    // window slides up and the messages that slide out of it would otherwise
    // vanish (they sit below the fresh window and above the first older
    // window). The merge dedupes the overlap between the demoted and the
    // fresh window, so the history never grows a gap after a refetch.
    //
    // Read the current window from the query cache imperatively instead of
    // closing over `newestQuery.data`: callers (ChatView.runTurn) capture this
    // callback at the start of an in-flight turn and invoke it later on
    // done/error/abort. A truncating edit in the meantime fires the
    // history-reset signal, which replaces the newest window in the cache; a
    // captured snapshot would still hold the PRE-truncation window (deleted
    // rows included) and demoting it would resurrect them as ghosts. Reading
    // at call time always demotes the window that is actually current.
    const snapshot = sessionId
      ? queryClient.getQueryData<MessageWindow>(["messages", sessionId])
      : undefined;
    if (sessionId && snapshot && snapshot.length >= MESSAGES_PAGE_SIZE) {
      setOlderState((prev) => {
        const same = prev && prev.sessionId === sessionId ? prev : null;
        const kept = (same?.windows ?? []).filter(
          (w) => w[0]?.id !== snapshot[0].id,
        );
        return {
          sessionId,
          windows: [snapshot, ...kept],
          noMoreOlder: same?.noMoreOlder ?? false,
        };
      });
    }
    await newestQuery.refetch();
  }, [sessionId, newestQuery.refetch, queryClient]);

  return {
    messages,
    error: newestQuery.error,
    // F7 (S3): the first-load state of the newest window, exposed so ChatView
    // can say "I am fetching" instead of rendering an empty conversation.
    isLoading: newestQuery.isLoading,
    isPending: newestQuery.isPending,
    isFetching: newestQuery.isFetching,
    fetchStatus: newestQuery.fetchStatus,
    hasMore,
    loadOlder,
    isLoadingOlder,
    loadOlderError,
    refetch,
  };
}
