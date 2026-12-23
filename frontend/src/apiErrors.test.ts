import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { extractApiErrorMessage, formatRequestError } from './apiErrors';
import { ChatView } from './components/ChatView';

describe('API and network error formatting', () => {
  it('condenses raw Gemini 429 daily quota details cleanly', () => {
    const rawDetail =
      "The language model request could not be completed: Gemini request failed: 429 RESOURCE_EXHAUSTED. {'error': {'code': 429, 'message': 'You exceeded your current quota, PerDay... Please retry in 16h2m1.05s.'}}";
    const msg = extractApiErrorMessage(429, { detail: rawDetail }, 'Request failed');
    expect(msg).toContain('Daily AI request quota reached');
    expect(msg).toContain('16h2m');
    expect(msg).not.toContain("{'error':");
  });

  it('uses clean status-code fallbacks and strips unknown error dicts', () => {
    expect(extractApiErrorMessage(503, null, 'Request failed')).toContain('Service temporarily unavailable');
    expect(extractApiErrorMessage(502, { detail: "{'error': {'code': 500}}" }, 'Request failed')).toContain(
      'could not be completed',
    );
    const cleanBackendDaily =
      'Daily AI request quota reached (500 requests/day on gemini-3.5-flash-lite). Retry in about 16h 2m, or switch to another model.';
    expect(extractApiErrorMessage(429, { detail: cleanBackendDaily }, 'Request failed')).toBe(
      cleanBackendDaily,
    );
    expect(formatRequestError(new TypeError('Failed to fetch'), 'Fallback', true)).toContain(
      'Unable to reach the QueryTutor backend',
    );
    expect(formatRequestError(new TypeError('Failed to fetch'), 'Fallback', false)).toContain(
      'You appear to be offline',
    );
  });
});

describe('ChatView LatticeLoader', () => {
  it('renders unboxed left-aligned default-colored Thinking loader without card chrome', () => {
    const html = renderToStaticMarkup(
      createElement(ChatView, {
        messages: [],
        draft: '',
        onDraftChange: () => {},
        onSubmit: () => {},
        onRetry: () => {},
        loading: true,
        activeCitation: null,
        onOpenCitation: () => {},
      }),
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('Thinking');
    expect(html).toContain('items-start');
    expect(html).not.toContain('0.0s');
    expect(html).not.toContain('Searching SQLite documentation');
    expect(html).not.toContain('shadow-sm flex items-center justify-center');
    expect(html).not.toContain('taking longer than usual');

    const slowHtml = renderToStaticMarkup(
      createElement(ChatView, {
        messages: [],
        draft: '',
        onDraftChange: () => {},
        onSubmit: () => {},
        onRetry: () => {},
        loading: true,
        slowRequest: true,
        activeCitation: null,
        onOpenCitation: () => {},
      }),
    );
    expect(slowHtml).toContain('Still working');
    expect(slowHtml).toContain('taking longer than usual');
  });
});
