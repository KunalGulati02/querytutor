/** Utilities for converting API and network failures into concise, user-friendly messages. */

function summarizeRawDetail(detail: string): string {
  const trimmed = detail.trim();
  if (!trimmed) return "";

  const looksRawPayload =
    trimmed.includes("{'error':") ||
    trimmed.includes('{"error":') ||
    trimmed.includes("request failed:") ||
    trimmed.length > 260;

  if (!looksRawPayload) {
    return trimmed;
  }

  const low = trimmed.toLowerCase();
  if (low.includes("429") || low.includes("resource_exhausted") || low.includes("quota")) {
    const isDaily =
      low.includes("perday") ||
      low.includes("per_day") ||
      low.includes("per day") ||
      low.includes("requests/day") ||
      low.includes("daily");
    const retryMatch = trimmed.match(/retry in\s+([0-9]+h[0-9]+m|\d+(?:\.\d+)?s)/i);
    if (isDaily) {
      return retryMatch
        ? `Daily AI request quota reached. Retry in ${retryMatch[1]}, or switch to another model.`
        : "Daily AI request quota reached. Try again later or switch models.";
    }
    return "AI provider rate limit reached. Please wait a moment and try again.";
  }

  if (low.includes("503") || low.includes("unavailable") || low.includes("high demand")) {
    return "The AI service is temporarily experiencing high demand. Please try again in a moment.";
  }

  if (low.includes("timed out") || low.includes("timeout")) {
    return "The AI request timed out. Please try again.";
  }

  return "The language model request could not be completed. Please try again.";
}

export function extractApiErrorMessage(
  status: number,
  body: unknown,
  fallback: string,
): string {
  const rawDetail =
    body &&
    typeof body === "object" &&
    "detail" in body &&
    typeof (body as { detail?: unknown }).detail === "string"
      ? (body as { detail: string }).detail
      : "";

  if (rawDetail) {
    return summarizeRawDetail(rawDetail);
  }

  if (status === 429) {
    return "AI request quota or rate limit reached. Please wait and try again.";
  }
  if (status === 503) {
    return "Service temporarily unavailable. Please try again in a moment.";
  }
  if (status === 504) {
    return "The request timed out. Please try again.";
  }
  return `${fallback} (${status})`;
}

export function formatRequestError(
  err: unknown,
  fallback: string,
  isOnline: boolean = typeof navigator !== "undefined" ? navigator.onLine : true,
): string {
  if (!isOnline) {
    return "You appear to be offline. Check your internet connection and try again.";
  }
  if (err instanceof TypeError && /fetch|network/i.test(err.message)) {
    return "Unable to reach the QueryTutor backend. Confirm the server is running.";
  }
  if (err instanceof Error && err.message.trim()) {
    return summarizeRawDetail(err.message);
  }
  return fallback;
}
