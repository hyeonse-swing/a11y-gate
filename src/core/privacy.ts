import { createHash } from 'node:crypto';

// Keep the real navigation target out of reports, terminal output and saved baselines.
export function reportPath(path: string): string {
  const segments = path.split(/[?#]/, 1)[0]!.split('/');
  return segments.map((segment, index) => {
    if (!segment) return '';
    let decoded: string;
    try { decoded = decodeURIComponent(segment); } catch { return '[redacted]'; }
    const parent = segments[index - 1] ?? '';
    if (/^(?:new|settings|me|create|edit|list|history|search|login|checkout|cart)$/i.test(decoded)) return segment;
    if (/^(?:members?|customers?|users?|orders?|accounts?|sessions?|profiles?|tokens?|reset-password)$/i.test(parent)
      || /[@%?#;=\\/]|\d{5,}|^[0-9]+$|^[\da-f-]{16,}$|^[\w-]{32,}$/i.test(decoded)) return '[redacted]';
    return segment;
  }).join('/') || '/';
}

// A stable, opaque route key prevents distinct private variants being counted as the same check.
export function comparisonPath(raw: string): string {
  if (/^\/\.qa-variant\/[a-f0-9]{24}$/.test(raw)) return raw;
  if (raw === reportPath(raw)) return raw;
  return '/.qa-variant/' + createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

export function reportUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin + reportPath(url.pathname);
  } catch { /* malformed input must not be echoed */ }
  return '[redacted-url]';
}

export function reportError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/https?:\/\/[^\s"'<>]+/gi, reportUrl)
    .replace(/(?:\/[^\s"'<>?#]*)[?#][^\s"'<>]+/g, reportPath)
    .replace(/[^\s@]+@[^\s@]+/g, '[redacted]');
}

// Match legacy fingerprints on original data first. Redact only the copy sent to a renderer.
export function shareable<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (field, item: unknown) => {
    if (field === 'htmlSnippet' || field === 'failureSummary') return '';
    if (field === 'target' && Array.isArray(item)) {
      return item.map(selector => typeof selector === 'string' && /^:root(?: > :nth-child\(\d+\))*$/.test(selector)
        ? selector : '[element]');
    }
    if (field === 'routes' && Array.isArray(item)) return item.map(route => comparisonPath(String(route)));
    if (typeof item === 'string') {
      if (field === 'route') return comparisonPath(item);
      if (field === 'selector') return '[element]';
      if (field === 'origin' || field === 'helpUrl') return reportUrl(item);
      if (field === 'reason') return reportError(item);
    }
    return item;
  })) as T;
}

// In-process waiver matching can use original selectors without serializing them.
export const localSelectors = new WeakMap<object, string[]>();
