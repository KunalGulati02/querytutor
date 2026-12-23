import type { StoredLearnerState } from "./practice/progress";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatar_url: string;
}

export interface AuthMeResponse {
  auth_enabled: boolean;
  authenticated: boolean;
  user: AuthUser | null;
}

function normalizeBase(apiBase: string): string {
  return apiBase.replace(/\/+$/, "") || "/api";
}

export function getGoogleLoginUrl(apiBase: string): string {
  return `${normalizeBase(apiBase)}/auth/google/login`;
}

export function shouldLoadExercises(
  sessionMode: "landing" | "guest" | "authenticated",
  activeMode: "ask" | "learn" | "practice" | "progress",
  exercisesLoaded: boolean,
): boolean {
  return (
    sessionMode !== "landing" &&
    (activeMode === "practice" || activeMode === "progress") &&
    !exercisesLoaded
  );
}

export function formatAuthError(code: string): string {
  if (code === "cancelled") {
    return "Google sign-in was cancelled. You can try again or continue as guest.";
  }
  return "Google sign-in could not be completed. Please try again or continue as guest.";
}

export async function fetchAuthMe(apiBase: string): Promise<AuthMeResponse> {
  try {
    const resp = await fetch(`${normalizeBase(apiBase)}/auth/me`, {
      method: "GET",
      credentials: "include",
    });
    if (!resp.ok) {
      return { auth_enabled: false, authenticated: false, user: null };
    }
    const data = (await resp.json()) as Partial<AuthMeResponse>;
    return {
      auth_enabled: Boolean(data.auth_enabled),
      authenticated: Boolean(data.authenticated && data.user),
      user: data.authenticated && data.user ? data.user : null,
    };
  } catch {
    return { auth_enabled: false, authenticated: false, user: null };
  }
}

export async function mergeRemoteProgress(
  apiBase: string,
  localState: StoredLearnerState,
): Promise<StoredLearnerState> {
  const resp = await fetch(`${normalizeBase(apiBase)}/progress/merge`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(localState),
  });
  if (!resp.ok) {
    throw new Error(`Progress merge failed (${resp.status})`);
  }
  return (await resp.json()) as StoredLearnerState;
}

export async function saveRemoteProgress(
  apiBase: string,
  state: StoredLearnerState,
): Promise<StoredLearnerState> {
  const resp = await fetch(`${normalizeBase(apiBase)}/progress`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(state),
  });
  if (!resp.ok) {
    throw new Error(`Progress save failed (${resp.status})`);
  }
  return (await resp.json()) as StoredLearnerState;
}

export async function logoutUser(apiBase: string): Promise<void> {
  try {
    await fetch(`${normalizeBase(apiBase)}/auth/logout`, {
      method: "POST",
      credentials: "include",
    });
  } catch {
    // Best-effort logout; local session state is still cleared.
  }
}

export interface CloudSyncCoordinator {
  isSynced: () => boolean;
  startInitialMerge: (
    localState: StoredLearnerState,
    onMerged: (merged: StoredLearnerState) => void,
    onError?: () => void,
  ) => Promise<void>;
  scheduleSave: (state: StoredLearnerState, delayMs?: number) => void;
  flushSaveNow: (state: StoredLearnerState) => Promise<void>;
  reset: () => void;
}

export function createCloudSyncCoordinator(
  apiBase: string,
  deps: {
    mergeFn?: typeof mergeRemoteProgress;
    saveFn?: typeof saveRemoteProgress;
  } = {},
): CloudSyncCoordinator {
  const mergeFn = deps.mergeFn ?? mergeRemoteProgress;
  const saveFn = deps.saveFn ?? saveRemoteProgress;

  let synced = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    isSynced: () => synced,
    async startInitialMerge(localState, onMerged, onError) {
      const currentGen = generation;
      synced = false;
      clearTimer();
      try {
        const merged = await mergeFn(apiBase, localState);
        if (generation !== currentGen) return;
        synced = true;
        onMerged(merged);
      } catch {
        if (generation !== currentGen) return;
        synced = false;
        onError?.();
      }
    },
    scheduleSave(state, delayMs = 500) {
      if (!synced) return;
      clearTimer();
      const currentGen = generation;
      timer = setTimeout(() => {
        timer = null;
        if (!synced || generation !== currentGen) return;
        void saveFn(apiBase, state).catch(() => {
          // Non-blocking: local progress remains intact.
        });
      }, delayMs);
    },
    async flushSaveNow(state) {
      if (!synced) return;
      clearTimer();
      const currentGen = generation;
      try {
        if (!synced || generation !== currentGen) return;
        await saveFn(apiBase, state);
      } catch {
        // Non-blocking: local progress remains intact.
      }
    },
    reset() {
      generation += 1;
      synced = false;
      clearTimer();
    },
  };
}
