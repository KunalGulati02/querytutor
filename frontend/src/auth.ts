import type { StoredLearnerState } from "./practice/progress";

export type AuthStatus = "loading" | "ready" | "error";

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
  transient_error?: boolean;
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

const DEFAULT_AUTH_RETRY_DELAYS_MS = [1000, 2000];
const DEFAULT_AUTH_TIMEOUT_MS = 8000;
const TRANSIENT_HTTP_STATUSES = new Set([500, 502, 503, 504]);

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchAuthMe(
  apiBase: string,
  options: { retryDelaysMs?: number[]; timeoutMs?: number } = {},
): Promise<AuthMeResponse> {
  const retryDelays = options.retryDelaysMs ?? DEFAULT_AUTH_RETRY_DELAYS_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS;
  const url = `${normalizeBase(apiBase)}/auth/me`;

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        method: "GET",
        credentials: "include",
        signal: controller.signal,
      });
      if (resp.status === 401) {
        return {
          auth_enabled: true,
          authenticated: false,
          user: null,
          transient_error: false,
        };
      }
      if (TRANSIENT_HTTP_STATUSES.has(resp.status)) {
        if (attempt < retryDelays.length) {
          await sleep(retryDelays[attempt]);
          continue;
        }
        return {
          auth_enabled: false,
          authenticated: false,
          user: null,
          transient_error: true,
        };
      }
      if (!resp.ok) {
        return {
          auth_enabled: false,
          authenticated: false,
          user: null,
          transient_error: false,
        };
      }
      const data = (await resp.json()) as Partial<AuthMeResponse>;
      return {
        auth_enabled: Boolean(data.auth_enabled),
        authenticated: Boolean(data.authenticated && data.user),
        user: data.authenticated && data.user ? data.user : null,
        transient_error: false,
      };
    } catch {
      if (attempt < retryDelays.length) {
        await sleep(retryDelays[attempt]);
        continue;
      }
      return {
        auth_enabled: false,
        authenticated: false,
        user: null,
        transient_error: true,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    auth_enabled: false,
    authenticated: false,
    user: null,
    transient_error: true,
  };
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

export const HAD_SESSION_STORAGE_KEY = "qt-had-session";

export function readHadSessionHint(
  storage: Pick<Storage, "getItem"> | null | undefined = typeof window !== "undefined"
    ? window.localStorage
    : null,
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(HAD_SESSION_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeHadSessionHint(
  hadSession: boolean,
  storage: Pick<Storage, "setItem" | "removeItem"> | null | undefined = typeof window !== "undefined"
    ? window.localStorage
    : null,
): void {
  if (!storage) return;
  try {
    if (hadSession) {
      storage.setItem(HAD_SESSION_STORAGE_KEY, "1");
    } else {
      storage.removeItem(HAD_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors cleanly.
  }
}

export function shouldShowSessionCheckScreen(
  sessionMode: "landing" | "guest" | "authenticated",
  authStatus: AuthStatus,
  hadSessionHint: boolean,
): boolean {
  return sessionMode === "landing" && authStatus === "loading" && hadSessionHint;
}

export const GUEST_SESSION_STORAGE_KEY = "qt-session-mode";

export function resolveInitialSessionMode(
  search: string = typeof window !== "undefined" ? window.location.search : "",
  sessionStore: Pick<Storage, "getItem"> | null | undefined = typeof window !== "undefined"
    ? window.sessionStorage
    : null,
): "landing" | "guest" {
  const params = new URLSearchParams(search);
  const viewParam = params.get("view");
  if (viewParam === "landing") return "landing";
  if (
    viewParam === "ask" ||
    viewParam === "learn" ||
    viewParam === "practice" ||
    viewParam === "progress" ||
    params.get("topic") ||
    params.get("exercise")
  ) {
    return "guest";
  }
  if (!sessionStore) return "landing";
  try {
    return sessionStore.getItem(GUEST_SESSION_STORAGE_KEY) === "guest"
      ? "guest"
      : "landing";
  } catch {
    return "landing";
  }
}

export function writeGuestSessionFlag(
  isGuest: boolean,
  sessionStore: Pick<Storage, "setItem" | "removeItem"> | null | undefined = typeof window !== "undefined"
    ? window.sessionStorage
    : null,
  legacyLocalStore: Pick<Storage, "removeItem"> | null | undefined = typeof window !== "undefined"
    ? window.localStorage
    : null,
): void {
  try {
    legacyLocalStore?.removeItem(GUEST_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors cleanly.
  }
  if (!sessionStore) return;
  try {
    if (isGuest) {
      sessionStore.setItem(GUEST_SESSION_STORAGE_KEY, "guest");
    } else {
      sessionStore.removeItem(GUEST_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors cleanly.
  }
}
