import type { ChatMessage, ConversationTurn } from "./types/api";

/**
 * Extract up to the last `maxTurns` completed (user + assistant) exchanges,
 * excluding error messages and any user turn whose reply failed or never completed.
 */
export function buildAskHistory(
  messages: ChatMessage[],
  maxTurns: number = 4,
): ConversationTurn[] {
  const completedTurns: ConversationTurn[][] = [];
  let pendingUser: ChatMessage | null = null;

  for (const msg of messages) {
    if (msg.error) {
      pendingUser = null;
      continue;
    }
    if (msg.role === "user") {
      pendingUser = msg;
      continue;
    }
    if (msg.role === "assistant" && pendingUser) {
      const userContent = pendingUser.content.trim();
      const assistantContent = msg.content.trim();
      if (userContent && assistantContent) {
        completedTurns.push([
          { role: "user", content: userContent },
          { role: "assistant", content: assistantContent },
        ]);
      }
      pendingUser = null;
    }
  }

  return completedTurns.slice(-Math.max(maxTurns, 0)).flat();
}

export interface AskRequestToken {
  sessionId: number;
  requestId: number;
  signal: AbortSignal;
}

/**
 * Coordinates in-flight /ask requests so starting a new session aborts and
 * discards any response or post-response example execution still in flight.
 */
export class AskRequestCoordinator {
  private sessionId = 0;
  private requestSeq = 0;
  private activeController: AbortController | null = null;

  public beginRequest(): AskRequestToken {
    this.activeController?.abort();
    const controller = new AbortController();
    this.activeController = controller;
    this.requestSeq += 1;
    return {
      sessionId: this.sessionId,
      requestId: this.requestSeq,
      signal: controller.signal,
    };
  }

  public isCurrent(token: AskRequestToken): boolean {
    return (
      token.sessionId === this.sessionId &&
      token.requestId === this.requestSeq &&
      !token.signal.aborted
    );
  }

  public isSessionCurrent(token: AskRequestToken): boolean {
    return token.sessionId === this.sessionId;
  }

  public finishRequest(token: AskRequestToken): void {
    if (this.requestSeq === token.requestId && this.activeController?.signal === token.signal) {
      this.activeController = null;
    }
  }

  public resetSession(): void {
    this.sessionId += 1;
    this.activeController?.abort();
    this.activeController = null;
  }
}
