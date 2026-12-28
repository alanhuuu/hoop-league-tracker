"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { parseSavedPlayerId, parseSavedPlayerIds } from "@/lib/saved-players";

interface SavedPlayersContextValue {
  user: { id: string; name: string; username?: string | null } | null;
  sessionPending: boolean;
  ids: ReadonlySet<number>;
  ready: boolean;
  pending: ReadonlySet<number>;
  error: string | null;
  toggle: (playerId: number) => void;
  retry: () => void;
}

const SavedPlayersContext = createContext<SavedPlayersContextValue | null>(null);

export function SavedPlayersProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const user = session?.user ?? null;
  const userId = user?.id;
  const currentUser = useRef(userId);
  currentUser.current = userId;
  const [snapshot, setSnapshot] = useState<{ userId: string; ids: Set<number> } | null>(null);
  const [pending, setPending] = useState<Set<number>>(new Set());
  const pendingRef = useRef(new Set<number>());
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const refreshVersion = useRef(0);
  const intentAttempted = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    pendingRef.current = new Set();
    setPending(new Set());
    setSnapshot(null);
    setError(null);
    intentAttempted.current = null;
    if (!userId) return () => controller.abort();
    const owner = userId;
    async function refresh() {
      if (pendingRef.current.size) return;
      const version = ++refreshVersion.current;
      try {
        const response = await fetch("/api/saved-players", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Saved players request failed.");
        const ids = new Set(parseSavedPlayerIds(await response.json()));
        if (!controller.signal.aborted && currentUser.current === owner && version === refreshVersion.current) {
          setSnapshot({ userId: owner, ids });
          setError(null);
        }
      } catch {
        if (!controller.signal.aborted && currentUser.current === owner && version === refreshVersion.current) {
          setError("Couldn’t load saved players. Please try again.");
        }
      }
    }
    void refresh();
    const onFocus = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      controller.abort();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [userId, attempt]);

  const ready = !!userId && snapshot?.userId === userId;
  const ids = ready ? snapshot.ids : new Set<number>();

  const setSaved = useCallback(async (playerId: number, saved: boolean) => {
    if (!userId || !ready || pendingRef.current.has(playerId)) return;
    const owner = userId;
    ++refreshVersion.current;
    pendingRef.current.add(playerId);
    setPending(new Set(pendingRef.current));
    setError(null);
    setSnapshot((current) => {
      if (current?.userId !== owner) return current;
      const next = new Set(current.ids);
      if (saved) next.add(playerId); else next.delete(playerId);
      return { userId: owner, ids: next };
    });
    try {
      const response = await fetch(`/api/saved-players/${playerId}`, { method: saved ? "PUT" : "DELETE" });
      if (!response.ok) throw new Error("Save request failed.");
      if (currentUser.current === owner) {
        const url = new URL(window.location.href);
        if (url.searchParams.get("save") === String(playerId)) {
          url.searchParams.delete("save");
          window.history.replaceState(null, "", url.pathname + url.search + url.hash);
        }
      }
    } catch {
      if (currentUser.current === owner) {
        setSnapshot((current) => {
          if (current?.userId !== owner) return current;
          const next = new Set(current.ids);
          if (saved) next.delete(playerId); else next.add(playerId);
          return { userId: owner, ids: next };
        });
        setError("Couldn’t update saved players. Your change wasn’t saved. Please try again.");
      }
    } finally {
      if (currentUser.current === owner) {
        pendingRef.current.delete(playerId);
        setPending(new Set(pendingRef.current));
      }
    }
  }, [userId, ready]);

  useEffect(() => {
    if (!ready || !userId || pathname !== "/players") return;
    const value = new URL(window.location.href).searchParams.get("save");
    const playerId = value ? parseSavedPlayerId(value) : null;
    if (playerId === null) return;
    const intent = `${userId}:${playerId}`;
    if (intentAttempted.current === intent) return;
    intentAttempted.current = intent;
    void setSaved(playerId, true);
  }, [ready, userId, pathname, setSaved]);

  function toggle(playerId: number) {
    if (sessionPending) return;
    if (!user) { router.push(`/sign-in?save=${playerId}`); return; }
    void setSaved(playerId, !ids.has(playerId));
  }

  return <SavedPlayersContext.Provider value={{ user, sessionPending, ids, ready, pending, error, toggle, retry: () => setAttempt((value) => value + 1) }}>
    {children}
  </SavedPlayersContext.Provider>;
}

export function useSavedPlayers() {
  const value = useContext(SavedPlayersContext);
  if (!value) throw new Error("SavedPlayersProvider is required.");
  return value;
}
