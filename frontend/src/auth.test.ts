import { describe, it, expect, vi, afterEach } from "vitest";
import {
  createCloudSyncCoordinator,
  fetchAuthMe,
  formatAuthError,
  getGoogleLoginUrl,
  logoutUser,
  mergeRemoteProgress,
  saveRemoteProgress,
  shouldLoadExercises,
} from "./auth";
import type { StoredLearnerState } from "./practice/progress";

const SAMPLE_STATE: StoredLearnerState = {
  version: 1,
  completedTopicIds: ["select"],
  practiceProgress: {
    "ex-01": {
      status: "solved",
      hintsRevealed: 0,
      usedSolutionHint: false,
      attempts: 1,
      lastSql: "SELECT * FROM students;",
    },
  },
  attemptLog: [],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("auth API client", () => {
  it("builds login URL and formats auth errors", () => {
    expect(getGoogleLoginUrl("/api/")).toBe("/api/auth/google/login");
    expect(formatAuthError("cancelled")).toContain("cancelled");
    expect(formatAuthError("oauth_failed")).toContain("could not be completed");
  });

  it("fetchAuthMe sets transient_error: false on 200 and 401, retries transient 502/503/network errors, and sets transient_error: true when retries exhaust", async () => {
    const fetchOk = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        auth_enabled: true,
        authenticated: true,
        user: {
          id: "u1",
          email: "ada@example.com",
          name: "Ada",
          avatar_url: "https://lh3.googleusercontent.com/a/1",
        },
      }),
    });
    vi.stubGlobal("fetch", fetchOk);

    const res = await fetchAuthMe("/api", { retryDelaysMs: [0, 0] });
    expect(res.authenticated).toBe(true);
    expect(res.transient_error).toBe(false);
    expect(res.user?.email).toBe("ada@example.com");
    expect(fetchOk).toHaveBeenCalledWith(
      "/api/auth/me",
      expect.objectContaining({
        method: "GET",
        credentials: "include",
      }),
    );

    // 401 is confirmed unauthenticated immediately without retrying.
    const fetch401 = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    vi.stubGlobal("fetch", fetch401);
    const res401 = await fetchAuthMe("/api", { retryDelaysMs: [0, 0] });
    expect(res401).toEqual({
      auth_enabled: true,
      authenticated: false,
      user: null,
      transient_error: false,
    });
    expect(fetch401).toHaveBeenCalledTimes(1);

    // Transient 502 then 503 then 200 recovers cleanly.
    const fetchRetry = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          auth_enabled: true,
          authenticated: true,
          user: { id: "u1", email: "ada@example.com", name: "Ada", avatar_url: "" },
        }),
      });
    vi.stubGlobal("fetch", fetchRetry);
    const recovered = await fetchAuthMe("/api", { retryDelaysMs: [0, 0] });
    expect(recovered.authenticated).toBe(true);
    expect(recovered.transient_error).toBe(false);
    expect(fetchRetry).toHaveBeenCalledTimes(3);

    // Persistent network error returns transient_error: true.
    const fetchDown = vi.fn().mockRejectedValue(new Error("Network down"));
    vi.stubGlobal("fetch", fetchDown);
    const fallback = await fetchAuthMe("/api", { retryDelaysMs: [0, 0] });
    expect(fallback).toEqual({
      auth_enabled: false,
      authenticated: false,
      user: null,
      transient_error: true,
    });
    expect(fetchDown).toHaveBeenCalledTimes(3);
  });

  it("mergeRemoteProgress, saveRemoteProgress, and logoutUser send credentials: 'include'", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => SAMPLE_STATE,
    });
    vi.stubGlobal("fetch", fetchMock);

    const merged = await mergeRemoteProgress("/api", SAMPLE_STATE);
    expect(merged).toEqual(SAMPLE_STATE);
    expect(fetchMock).toHaveBeenCalledWith("/api/progress/merge", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(SAMPLE_STATE),
    });

    const saved = await saveRemoteProgress("/api", SAMPLE_STATE);
    expect(saved).toEqual(SAMPLE_STATE);
    expect(fetchMock).toHaveBeenCalledWith("/api/progress", {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(SAMPLE_STATE),
    });

    await logoutUser("/api");
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    });
  });
});

describe("createCloudSyncCoordinator race-condition guard", () => {
  it("never calls PUT /progress before initial POST /progress/merge completes", async () => {
    vi.useFakeTimers();

    let resolveMerge!: (state: StoredLearnerState) => void;
    const mergeFn = vi.fn(
      () =>
        new Promise<StoredLearnerState>((resolve) => {
          resolveMerge = resolve;
        }),
    );
    const saveFn = vi.fn(async (_base: string, state: StoredLearnerState) => state);

    const coord = createCloudSyncCoordinator("/api", { mergeFn, saveFn });
    const onMerged = vi.fn();

    const mergePromise = coord.startInitialMerge(SAMPLE_STATE, onMerged);
    expect(coord.isSynced()).toBe(false);

    // Attempt scheduled and immediate saves while merge is still in flight.
    coord.scheduleSave(SAMPLE_STATE, 500);
    await coord.flushSaveNow(SAMPLE_STATE);
    await vi.advanceTimersByTimeAsync(1000);
    expect(saveFn).not.toHaveBeenCalled();

    // Complete initial merge.
    resolveMerge(SAMPLE_STATE);
    await mergePromise;

    expect(coord.isSynced()).toBe(true);
    expect(onMerged).toHaveBeenCalledWith(SAMPLE_STATE);

    // Now saves are allowed.
    coord.scheduleSave(SAMPLE_STATE, 500);
    expect(saveFn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(saveFn).toHaveBeenCalledTimes(1);
  });

  it("keeps synced false on merge error or reset", async () => {
    const mergeFn = vi.fn().mockRejectedValue(new Error("503"));
    const saveFn = vi.fn(async (_base: string, state: StoredLearnerState) => state);
    const coord = createCloudSyncCoordinator("/api", { mergeFn, saveFn });
    const onError = vi.fn();

    await coord.startInitialMerge(SAMPLE_STATE, vi.fn(), onError);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(coord.isSynced()).toBe(false);

    await coord.flushSaveNow(SAMPLE_STATE);
    expect(saveFn).not.toHaveBeenCalled();
  });
});

describe("shouldLoadExercises", () => {
  it("triggers exercise loading for both guest and authenticated sessions when entering practice or progress", () => {
    expect(shouldLoadExercises("authenticated", "practice", false)).toBe(true);
    expect(shouldLoadExercises("authenticated", "progress", false)).toBe(true);
    expect(shouldLoadExercises("guest", "practice", false)).toBe(true);
    expect(shouldLoadExercises("guest", "progress", false)).toBe(true);

    // Should not load on landing, on ask/learn, or once already loaded.
    expect(shouldLoadExercises("landing", "practice", false)).toBe(false);
    expect(shouldLoadExercises("authenticated", "ask", false)).toBe(false);
    expect(shouldLoadExercises("authenticated", "learn", false)).toBe(false);
    expect(shouldLoadExercises("authenticated", "practice", true)).toBe(false);
    expect(shouldLoadExercises("authenticated", "progress", true)).toBe(false);
  });
});
