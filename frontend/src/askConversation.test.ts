import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AskRequestCoordinator, buildAskHistory } from './askConversation';
import { ChatView } from './components/ChatView';
import type { ChatMessage } from './types/api';

describe('Ask conversation history and session coordinator', () => {
  it('buildAskHistory keeps last 4 completed turns and excludes error messages and failed turns', () => {
    const messages: ChatMessage[] = [
      { id: 'u1', role: 'user', content: 'turn 1', timestamp: '10:00' },
      { id: 'a1', role: 'assistant', content: 'answer 1', kind: 'answer', covered: true, timestamp: '10:00' },
      { id: 'u_err', role: 'user', content: 'failed question', timestamp: '10:01' },
      { id: 'a_err', role: 'assistant', content: 'Request failed (500)', timestamp: '10:01', error: true },
      { id: 'u2', role: 'user', content: 'turn 2', timestamp: '10:02' },
      { id: 'a2', role: 'assistant', content: 'answer 2', kind: 'answer', covered: true, timestamp: '10:02' },
      { id: 'u3', role: 'user', content: 'turn 3', timestamp: '10:03' },
      { id: 'a3', role: 'assistant', content: 'answer 3', kind: 'answer', covered: true, timestamp: '10:03' },
      { id: 'u4', role: 'user', content: 'turn 4', timestamp: '10:04' },
      { id: 'a4', role: 'assistant', content: 'answer 4', kind: 'answer', covered: false, timestamp: '10:04' },
      { id: 'u5', role: 'user', content: 'turn 5', timestamp: '10:05' },
      { id: 'a5', role: 'assistant', content: 'answer 5', kind: 'answer', covered: true, timestamp: '10:05' },
      { id: 'u_orphan', role: 'user', content: 'unanswered in-flight question', timestamp: '10:06' },
    ];

    const history = buildAskHistory(messages, 4);
    expect(history).toEqual([
      { role: 'user', content: 'turn 2' },
      { role: 'assistant', content: 'answer 2' },
      { role: 'user', content: 'turn 3' },
      { role: 'assistant', content: 'answer 3' },
      { role: 'user', content: 'turn 4' },
      { role: 'assistant', content: 'answer 4' },
      { role: 'user', content: 'turn 5' },
      { role: 'assistant', content: 'answer 5' },
    ]);
    expect(JSON.stringify(history)).not.toContain('failed question');
    expect(JSON.stringify(history)).not.toContain('Request failed');
    expect(JSON.stringify(history)).not.toContain('turn 1');
    expect(JSON.stringify(history)).not.toContain('unanswered in-flight');
  });

  it('AskRequestCoordinator aborts and discards in-flight responses when starting a new session', () => {
    const coord = new AskRequestCoordinator();
    const token1 = coord.beginRequest();
    expect(coord.isCurrent(token1)).toBe(true);
    expect(coord.isSessionCurrent(token1)).toBe(true);
    expect(token1.signal.aborted).toBe(false);

    // New session invalidates token1 completely and aborts fetch
    coord.resetSession();
    expect(token1.signal.aborted).toBe(true);
    expect(coord.isCurrent(token1)).toBe(false);
    expect(coord.isSessionCurrent(token1)).toBe(false);

    // New request in new session is unaffected by prior aborted token
    const token2 = coord.beginRequest();
    expect(coord.isCurrent(token2)).toBe(true);
    expect(token2.signal.aborted).toBe(false);
  });

  it('ChatView hides Not covered and Cited SQLite Docs chips on small_talk and unclear replies', () => {
    const messages: ChatMessage[] = [
      { id: 'u1', role: 'user', content: 'thanks', timestamp: '10:00' },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Happy to help!',
        kind: 'small_talk',
        covered: false,
        citations: [],
        timestamp: '10:00',
      },
      { id: 'u2', role: 'user', content: 'explain that', timestamp: '10:01' },
      {
        id: 'a2',
        role: 'assistant',
        content: 'Which SQLite clause did you mean?',
        kind: 'unclear',
        covered: false,
        citations: [],
        timestamp: '10:01',
      },
    ];

    const html = renderToStaticMarkup(
      createElement(ChatView, {
        messages,
        draft: '',
        onDraftChange: () => {},
        loading: false,
        onSubmit: () => {},
        onRetry: () => {},
        onOpenCitation: () => {},
        activeCitation: null,
      }),
    );
    expect(html).toContain('Happy to help!');
    expect(html).toContain('Which SQLite clause did you mean?');
    expect(html).not.toContain('Not covered');
    expect(html).not.toContain('Cited SQLite Docs');
  });
});
