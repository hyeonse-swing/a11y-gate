import { comparisonPath, localSelectors } from './privacy.js';
import { createHash } from 'node:crypto';
import {
  BASELINE_SCHEMA_VERSION,
  COMPARISON_SCHEMA_VERSION,
  DEFAULT_VIEWPORTS,
  IMPACT_RANK,
  REPORT_SCHEMA_VERSION,
  type A11yBaseline,
  type A11yBaselineEntry,
  type A11yComparison,
  type A11yExpiredWaiver,
  type A11yImpact,
  type A11yReport,
  type A11yReportSummary,
  type A11yScanTarget,
  type A11yViolation,
  type A11yViolationFingerprintInput,
  type A11yWaivedViolation,
  type A11yWaiver,
  type CompareOptions,
  type FailOnImpact,
  type ThemeMode,
  type ViewportSpec,
} from './types.js';

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const VALID_IMPACTS = new Set<A11yImpact>(['minor', 'moderate', 'serious', 'critical', 'unknown']);
const VALID_FAIL_ON = new Set<FailOnImpact>(['minor', 'moderate', 'serious', 'critical']);
const VALID_THEMES = new Set<ThemeMode>(['light', 'dark']);

/**
 * Computes a deterministic 16-character lowercase SHA-256 hex fingerprint
 * from `[route, theme, viewport, ruleId, target.join(' >> ')]`.
 */
export function fingerprintViolation(v: A11yViolationFingerprintInput): string {
  const payload = JSON.stringify([v.route, v.theme, v.viewport, v.ruleId, v.target.join(' >> ')]);
  return createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

export function normalizeImpact(value: unknown): A11yImpact {
  if (typeof value === 'string' && VALID_IMPACTS.has(value as A11yImpact)) {
    return value as A11yImpact;
  }
  return 'unknown';
}

export function parseFailOn(value: string): FailOnImpact {
  const normalized = value.trim().toLowerCase();
  if (!VALID_FAIL_ON.has(normalized as FailOnImpact)) {
    throw new Error(`Invalid --fail-on value "${value}". Expected one of: minor, moderate, serious, critical.`);
  }
  return normalized as FailOnImpact;
}

export function impactMeetsThreshold(impact: A11yImpact, failOn: FailOnImpact): boolean {
  return IMPACT_RANK[impact] >= IMPACT_RANK[failOn];
}

export function normalizeRoute(route: string): string {
  const trimmed = route.trim();
  if (!trimmed) return '/';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function parseThemes(raw: string | readonly string[]): ThemeMode[] {
  const parts = (typeof raw === 'string' ? raw.split(',') : [...raw])
    .map(part => part.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error('At least one theme is required (light, dark).');
  }
  const seen = new Set<ThemeMode>();
  const result: ThemeMode[] = [];
  for (const part of parts) {
    if (!VALID_THEMES.has(part as ThemeMode)) {
      throw new Error(`Invalid theme "${part}". Expected "light" or "dark".`);
    }
    const theme = part as ThemeMode;
    if (!seen.has(theme)) {
      seen.add(theme);
      result.push(theme);
    }
  }
  return result;
}

export function parseViewportSpecs(raw: string | readonly string[]): ViewportSpec[] {
  const parts = (typeof raw === 'string' ? raw.split(',') : [...raw])
    .map(part => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error('At least one viewport is required (e.g. desktop, mobile, or 1440x900).');
  }
  const seen = new Set<string>();
  const specs: ViewportSpec[] = [];
  for (const part of parts) {
    const lower = part.toLowerCase();
    let spec: ViewportSpec;
    if (lower === 'desktop' || lower === 'mobile') {
      const preset = DEFAULT_VIEWPORTS[lower];
      spec = { name: lower, width: preset.width, height: preset.height };
    } else {
      const namedMatch = /^([a-z0-9_-]+)=(\d+)x(\d+)$/i.exec(part);
      const dimMatch = /^(\d+)x(\d+)$/i.exec(part);
      if (namedMatch) {
        spec = {
          name: namedMatch[1].toLowerCase(),
          width: Number.parseInt(namedMatch[2], 10),
          height: Number.parseInt(namedMatch[3], 10),
        };
      } else if (dimMatch) {
        const width = Number.parseInt(dimMatch[1], 10);
        const height = Number.parseInt(dimMatch[2], 10);
        spec = { name: `${width}x${height}`, width, height };
      } else {
        throw new Error(`Invalid viewport "${part}". Expected desktop, mobile, WxH (e.g. 1440x900), or name=WxH.`);
      }
      if (spec.width < 100 || spec.width > 8192 || spec.height < 100 || spec.height > 8192) {
        throw new Error(`Viewport "${part}" dimensions must be between 100 and 8192 pixels.`);
      }
    }
    if (!seen.has(spec.name)) {
      seen.add(spec.name);
      specs.push(spec);
    }
  }
  return specs;
}

function parseJsonInput(input: string | unknown, label: string): unknown {
  if (typeof input === 'string') {
    try {
      return JSON.parse(input);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid ${label} JSON: ${detail}`);
    }
  }
  return input;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Expected non-empty string for "${field}".`);
  }
  return value;
}

function assertString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new Error(`Expected string for "${field}".`);
  }
  return value;
}

function assertStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw new Error(`Expected string[] for "${field}".`);
  }
  return [...value];
}

function isViewportDimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function assertTheme(value: unknown, field: string): ThemeMode {
  if (typeof value !== 'string' || !VALID_THEMES.has(value as ThemeMode)) {
    throw new Error(`Expected theme "light" or "dark" for "${field}".`);
  }
  return value as ThemeMode;
}

function parseExpirationTimestamp(expiresAt: string, field: string): number {
  const trimmed = expiresAt.trim();
  if (!trimmed) {
    throw new Error(`Expected non-empty ISO date string for "${field}".`);
  }
  const isoCandidate = DATE_ONLY_PATTERN.test(trimmed) ? `${trimmed}T23:59:59.999Z` : trimmed;
  const parsed = Date.parse(isoCandidate);
  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid ISO date "${expiresAt}" for "${field}".`);
  }
  return parsed;
}

function parseViolation(raw: unknown, index: number): A11yViolation {
  if (!isRecord(raw)) {
    throw new Error(`Expected object at violations[${index}].`);
  }
  const route = assertNonEmptyString(raw.route, `violations[${index}].route`);
  const theme = assertTheme(raw.theme, `violations[${index}].theme`);
  const viewport = assertNonEmptyString(raw.viewport, `violations[${index}].viewport`);
  const ruleId = assertNonEmptyString(raw.ruleId, `violations[${index}].ruleId`);
  const target = assertStringArray(raw.target, `violations[${index}].target`);
  const impact = normalizeImpact(raw.impact);
  const fingerprint =
    typeof raw.fingerprint === 'string' && raw.fingerprint.trim().length > 0
      ? raw.fingerprint.trim()
      : fingerprintViolation({ route, theme, viewport, ruleId, target });

  return {
    fingerprint,
    route,
    theme,
    viewport,
    ruleId,
    impact,
    description: typeof raw.description === 'string' ? raw.description : '',
    help: typeof raw.help === 'string' ? raw.help : '',
    helpUrl: typeof raw.helpUrl === 'string' ? raw.helpUrl : '',
    tags: Array.isArray(raw.tags) ? assertStringArray(raw.tags, `violations[${index}].tags`) : [],
    target,
    htmlSnippet: typeof raw.htmlSnippet === 'string' ? raw.htmlSnippet : '',
    failureSummary: typeof raw.failureSummary === 'string' ? raw.failureSummary : '',
  };
}

function buildReportSummary(violations: readonly A11yViolation[], targetCount: number): A11yReportSummary {
  const byImpact: Record<A11yImpact, number> = {
    critical: 0,
    serious: 0,
    moderate: 0,
    minor: 0,
    unknown: 0,
  };
  const byTheme: Record<ThemeMode, number> = {
    light: 0,
    dark: 0,
  };
  for (const v of violations) {
    byImpact[v.impact] += 1;
    byTheme[v.theme] += 1;
  }
  return {
    totalTargets: targetCount,
    totalViolations: violations.length,
    byImpact,
    byTheme,
  };
}

export function parseReportJson(input: string | unknown): A11yReport {
  const raw = parseJsonInput(input, 'report');
  if (!isRecord(raw)) {
    throw new Error('Invalid report JSON: expected a top-level object.');
  }
  if (raw.schemaVersion !== REPORT_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported report schemaVersion "${String(raw.schemaVersion)}". Expected "${REPORT_SCHEMA_VERSION}".`,
    );
  }
  if (!Array.isArray(raw.violations)) {
    throw new Error('Invalid report JSON: expected "violations" array.');
  }
  const violations = raw.violations.map((v, i) => parseViolation(v, i));
  const routes = Array.isArray(raw.routes)
    ? assertStringArray(raw.routes, 'routes')
    : Array.from(new Set(violations.map(v => v.route)));
  const themes = Array.isArray(raw.themes)
    ? raw.themes.map((t, i) => assertTheme(t, `themes[${i}]`))
    : (['light', 'dark'] as ThemeMode[]);
  const viewports: ViewportSpec[] = Array.isArray(raw.viewports)
    ? raw.viewports.map((vp, i) => {
        if (!isRecord(vp)) throw new Error(`Expected object at viewports[${i}].`);
        const name = assertNonEmptyString(vp.name, `viewports[${i}].name`);
        if (typeof vp.width !== 'number' || typeof vp.height !== 'number') {
          throw new Error(`Expected numeric width/height at viewports[${i}].`);
        }
        return { name, width: vp.width, height: vp.height };
      })
    : [];
  const tags = Array.isArray(raw.tags) ? assertStringArray(raw.tags, 'tags') : [];
  const targets: A11yScanTarget[] = Array.isArray(raw.targets)
    ? raw.targets.map((t, i) => {
        if (!isRecord(t)) throw new Error(`Expected object at targets[${i}].`);
        return {
          route: assertNonEmptyString(t.route, `targets[${i}].route`),
          url: assertString(t.url, `targets[${i}].url`),
          theme: assertTheme(t.theme, `targets[${i}].theme`),
          viewport: assertNonEmptyString(t.viewport, `targets[${i}].viewport`),
          width: typeof t.width === 'number' ? t.width : 0,
          height: typeof t.height === 'number' ? t.height : 0,
          ...(t.evaluatedRules !== undefined
            ? { evaluatedRules: assertStringArray(t.evaluatedRules, `targets[${i}].evaluatedRules`) }
            : {}),
          violationCount: typeof t.violationCount === 'number' ? t.violationCount : 0,
          passesCount: typeof t.passesCount === 'number' ? t.passesCount : 0,
          incompleteCount: typeof t.incompleteCount === 'number' ? t.incompleteCount : 0,
          durationMs: typeof t.durationMs === 'number' ? t.durationMs : 0,
        };
      })
    : [];

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    generatedAt: assertNonEmptyString(raw.generatedAt, 'generatedAt'),
    toolVersion: typeof raw.toolVersion === 'string' ? raw.toolVersion : '0.0.0',
    origin: assertNonEmptyString(raw.origin, 'origin'),
    routes,
    themes,
    viewports,
    tags,
    axeVersion: typeof raw.axeVersion === 'string' ? raw.axeVersion : 'unknown',
    ...(typeof raw.browserVersion === 'string' ? { browserVersion: raw.browserVersion } : {}),
    targets,
    summary: buildReportSummary(violations, targets.length),
    violations,
  };
}

function parseBaselineEntry(raw: unknown, index: number): A11yBaselineEntry {
  if (!isRecord(raw)) {
    throw new Error(`Expected object at entries[${index}].`);
  }
  const route = assertNonEmptyString(raw.route, `entries[${index}].route`);
  const theme = assertTheme(raw.theme, `entries[${index}].theme`);
  const viewport = assertNonEmptyString(raw.viewport, `entries[${index}].viewport`);
  const ruleId = assertNonEmptyString(raw.ruleId, `entries[${index}].ruleId`);
  const target = assertStringArray(raw.target, `entries[${index}].target`);
  const impact = normalizeImpact(raw.impact);
  const fingerprint = assertNonEmptyString(raw.fingerprint, `entries[${index}].fingerprint`);

  return {
    fingerprint,
    route,
    theme,
    viewport,
    ...(isViewportDimension(raw.width) && isViewportDimension(raw.height) ? { width: raw.width, height: raw.height } : {}),
    ruleId,
    impact,
    target,
    ...(typeof raw.reason === 'string' && raw.reason.trim().length > 0 ? { reason: raw.reason } : {}),
  };
}

function parseWaiver(raw: unknown, index: number): A11yWaiver {
  if (!isRecord(raw)) {
    throw new Error(`Expected object at waivers[${index}].`);
  }
  const reason = assertNonEmptyString(raw.reason, `waivers[${index}].reason`);
  const id = typeof raw.id === 'string' && raw.id.trim().length > 0 ? raw.id.trim() : undefined;
  const fingerprint =
    typeof raw.fingerprint === 'string' && raw.fingerprint.trim().length > 0 ? raw.fingerprint.trim() : undefined;
  const ruleId = typeof raw.ruleId === 'string' && raw.ruleId.trim().length > 0 ? raw.ruleId.trim() : undefined;
  const route = typeof raw.route === 'string' && raw.route.trim().length > 0 ? raw.route.trim() : undefined;
  const selector =
    typeof raw.selector === 'string' && raw.selector.trim().length > 0 ? raw.selector.trim() : undefined;
  let expiresAt: string | undefined;
  if (raw.expiresAt !== undefined) {
    const rawExpires = assertNonEmptyString(raw.expiresAt, `waivers[${index}].expiresAt`);
    parseExpirationTimestamp(rawExpires, `waivers[${index}].expiresAt`);
    expiresAt = rawExpires;
  }

  if (!fingerprint && !ruleId && !route && !selector) {
    throw new Error(
      `Waiver at waivers[${index}] must specify at least one matcher (fingerprint, ruleId, route, or selector).`,
    );
  }

  return {
    ...(id ? { id } : {}),
    ...(fingerprint ? { fingerprint } : {}),
    ...(ruleId ? { ruleId } : {}),
    ...(route ? { route } : {}),
    ...(selector ? { selector } : {}),
    reason,
    ...(expiresAt ? { expiresAt } : {}),
  };
}

export function parseBaselineJson(input: string | unknown): A11yBaseline {
  const raw = parseJsonInput(input, 'baseline');
  if (!isRecord(raw)) {
    throw new Error('Invalid baseline JSON: expected a top-level object.');
  }
  if (raw.schemaVersion !== BASELINE_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported baseline schemaVersion "${String(raw.schemaVersion)}". Expected "${BASELINE_SCHEMA_VERSION}".`,
    );
  }
  if (!Array.isArray(raw.entries)) {
    throw new Error('Invalid baseline JSON: expected "entries" array.');
  }
  const entries = raw.entries.map((entry, i) => parseBaselineEntry(entry, i));
  let waivers: A11yWaiver[] | undefined;
  if (raw.waivers !== undefined) {
    if (!Array.isArray(raw.waivers)) {
      throw new Error('Invalid baseline JSON: expected "waivers" to be an array.');
    }
    waivers = raw.waivers.map((waiver, i) => parseWaiver(waiver, i));
  }

  return {
    schemaVersion: BASELINE_SCHEMA_VERSION,
    generatedAt: assertNonEmptyString(raw.generatedAt, 'generatedAt'),
    entries,
    ...(waivers ? { waivers } : {}),
  };
}

export function createBaselineFromReport(
  report: A11yReport,
  options: { reason?: string; generatedAt?: string; waivers?: A11yWaiver[] } = {},
): A11yBaseline {
  const seen = new Set<string>();
  const entries: A11yBaselineEntry[] = [];
  const sizesByTarget = new Map<string, Pick<A11yScanTarget, 'width' | 'height'> | null>();
  for (const target of report.targets) {
    const key = scanTargetKey(target);
    const priorSize = sizesByTarget.get(key);
    const { width, height } = target;
    if (!isViewportDimension(width) || !isViewportDimension(height) ||
        (priorSize !== undefined && (priorSize?.width !== width || priorSize.height !== height))) {
      sizesByTarget.set(key, null);
    } else {
      sizesByTarget.set(key, { width, height });
    }
  }
  for (const v of report.violations) {
    if (seen.has(v.fingerprint)) continue;
    seen.add(v.fingerprint);
    entries.push({
      fingerprint: v.fingerprint,
      route: v.route,
      theme: v.theme,
      viewport: v.viewport,
      ...sizesByTarget.get(scanTargetKey(v)),
      ruleId: v.ruleId,
      impact: v.impact,
      target: [...v.target],
      ...(options.reason ? { reason: options.reason } : {}),
    });
  }
  entries.sort((a, b) =>
    `${a.route}\0${a.theme}\0${a.viewport}\0${a.ruleId}\0${a.fingerprint}`.localeCompare(
      `${b.route}\0${b.theme}\0${b.viewport}\0${b.ruleId}\0${b.fingerprint}`,
    ),
  );
  return {
    schemaVersion: BASELINE_SCHEMA_VERSION,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    entries,
    ...(options.waivers && options.waivers.length > 0 ? { waivers: options.waivers } : {}),
  };
}

export function isWaiverExpired(waiver: A11yWaiver, now: Date | string | number = Date.now()): boolean {
  if (!waiver.expiresAt) return false;
  const nowMs =
    typeof now === 'number'
      ? now
      : now instanceof Date
        ? now.getTime()
        : parseExpirationTimestamp(now, 'now');
  const expiresMs = parseExpirationTimestamp(waiver.expiresAt, 'waiver.expiresAt');
  return expiresMs < nowMs;
}

export function matchesWaiver(violation: A11yViolation, waiver: A11yWaiver): boolean {
  if (waiver.fingerprint && violation.fingerprint !== waiver.fingerprint) return false;
  if (waiver.ruleId && violation.ruleId !== waiver.ruleId) return false;
  if (waiver.route && comparisonPath(violation.route) !== comparisonPath(waiver.route)) return false;
  if (waiver.selector) {
    const target = [...violation.target, ...(localSelectors.get(violation) ?? [])];
    const joined = target.join(' >> ');
    const matched = target.some(sel => sel === waiver.selector || sel.includes(waiver.selector!)) ||
      joined.includes(waiver.selector);
    if (!matched) return false;
  }
  return true;
}

function sortViolations(items: A11yViolation[]): A11yViolation[] {
  return [...items].sort((a, b) => {
    const rankDiff = IMPACT_RANK[b.impact] - IMPACT_RANK[a.impact];
    if (rankDiff !== 0) return rankDiff;
    return `${a.route}\0${a.theme}\0${a.viewport}\0${a.ruleId}\0${a.fingerprint}`.localeCompare(
      `${b.route}\0${b.theme}\0${b.viewport}\0${b.ruleId}\0${b.fingerprint}`,
    );
  });
}

function scanTargetKey({ route, theme, viewport }: Pick<A11yScanTarget, 'route' | 'theme' | 'viewport'>): string {
  return JSON.stringify([route, theme, viewport]);
}

function scanCoverageKey(
  { route, theme, viewport, width, height }: Pick<A11yBaselineEntry, 'route' | 'theme' | 'viewport' | 'width' | 'height'>,
): string | undefined {
  if (isViewportDimension(width) && isViewportDimension(height)) {
    return JSON.stringify([comparisonPath(route), theme, viewport, width, height]);
  }
}

export function compareReports(
  baseline: A11yBaseline | null,
  current: A11yReport,
  options: CompareOptions = {},
): A11yComparison {
  const failOn: FailOnImpact = options.failOn ?? 'minor';
  const failOnExpiredWaivers = options.failOnExpiredWaivers ?? true;
  const nowDate =
    options.now instanceof Date
      ? options.now
      : typeof options.now === 'string'
        ? new Date(Date.parse(options.now))
        : new Date();
  if (Number.isNaN(nowDate.getTime())) {
    throw new Error(`Invalid "now" timestamp: ${String(options.now)}`);
  }
  const nowMs = nowDate.getTime();

  // Deduplicate current violations by fingerprint while preserving deterministic order
  const dedupedCurrent: A11yViolation[] = [];
  const seenCurrent = new Set<string>();
  for (const v of current.violations) {
    if (seenCurrent.has(v.fingerprint)) continue;
    seenCurrent.add(v.fingerprint);
    dedupedCurrent.push(v);
  }

  const allWaivers = baseline?.waivers ?? [];
  const activeWaivers: A11yWaiver[] = [];
  const expiredWaiverEntries: Array<{ waiver: A11yWaiver; expiredAt: string; matchedCount: number }> = [];

  for (const waiver of allWaivers) {
    if (waiver.expiresAt && isWaiverExpired(waiver, nowMs)) {
      expiredWaiverEntries.push({
        waiver,
        expiredAt: waiver.expiresAt,
        matchedCount: 0,
      });
    } else {
      activeWaivers.push(waiver);
    }
  }

  for (const expired of expiredWaiverEntries) {
    for (const v of dedupedCurrent) {
      if (matchesWaiver(v, expired.waiver)) {
        expired.matchedCount += 1;
      }
    }
  }

  const baselineMap = new Map<string, A11yBaselineEntry>();
  if (baseline) {
    for (const entry of baseline.entries) {
      baselineMap.set(entry.fingerprint, entry);
    }
  }

  const newViolations: A11yViolation[] = [];
  const persistedViolations: A11yViolation[] = [];
  const waivedViolations: A11yWaivedViolation[] = [];

  for (const violation of dedupedCurrent) {
    const matchedWaiver = activeWaivers.find(w => matchesWaiver(violation, w));
    if (matchedWaiver) {
      waivedViolations.push({ violation, waiver: matchedWaiver });
      continue;
    }
    if (baseline && baselineMap.has(violation.fingerprint)) {
      persistedViolations.push(violation);
    } else {
      newViolations.push(violation);
    }
  }

  const resolvedViolations: A11yBaselineEntry[] = [];
  const unscannedViolations: A11yBaselineEntry[] = [];
  if (baseline) {
    const scannedRules = new Map<string, Set<string>>();
    for (const target of current.targets) {
      const key = scanCoverageKey(target);
      if (!key || !target.evaluatedRules) continue;
      const rules = scannedRules.get(key) ?? new Set<string>();
      for (const rule of target.evaluatedRules) rules.add(rule);
      scannedRules.set(key, rules);
    }
    for (const entry of baseline.entries) {
      if (seenCurrent.has(entry.fingerprint)) continue;
      const key = scanCoverageKey(entry);
      if (key && scannedRules.get(key)?.has(entry.ruleId)) {
        resolvedViolations.push(entry);
      } else {
        unscannedViolations.push(entry);
      }
    }
  }

  const sortedNew = sortViolations(newViolations);
  const sortedPersisted = sortViolations(persistedViolations);
  const failingNewCount = sortedNew.filter(v => impactMeetsThreshold(v.impact, failOn)).length;
  const expiredWaivers: A11yExpiredWaiver[] = expiredWaiverEntries;
  const passed = failingNewCount === 0 && (!failOnExpiredWaivers || expiredWaivers.length === 0);

  return {
    schemaVersion: COMPARISON_SCHEMA_VERSION,
    comparedAt: nowDate.toISOString(),
    passed,
    failOn,
    failOnExpiredWaivers,
    hasBaseline: baseline !== null,
    origin: current.origin,
    routes: [...current.routes],
    themes: [...current.themes],
    viewports: current.viewports.map(v => v.name),
    tags: [...current.tags],
    summary: {
      totalCurrent: dedupedCurrent.length,
      newCount: sortedNew.length,
      resolvedCount: resolvedViolations.length,
      ...(unscannedViolations.length ? { unscannedCount: unscannedViolations.length } : {}),
      persistedCount: sortedPersisted.length,
      waivedCount: waivedViolations.length,
      expiredWaiverCount: expiredWaivers.length,
      failingNewCount,
    },
    newViolations: sortedNew,
    resolvedViolations,
    ...(unscannedViolations.length ? { unscannedViolations } : {}),
    persistedViolations: sortedPersisted,
    waivedViolations,
    expiredWaivers,
  };
}
