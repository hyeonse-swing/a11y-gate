export const REPORT_SCHEMA_VERSION = 'a11y-gate/report-1' as const;
export const BASELINE_SCHEMA_VERSION = 'a11y-gate/baseline-1' as const;
export const COMPARISON_SCHEMA_VERSION = 'a11y-gate/comparison-1' as const;

export type ThemeMode = 'light' | 'dark';

export type FailOnImpact = 'minor' | 'moderate' | 'serious' | 'critical';

export type A11yImpact = FailOnImpact | 'unknown';

export const IMPACT_RANK: Readonly<Record<A11yImpact, number>> = {
  unknown: 0,
  minor: 1,
  moderate: 2,
  serious: 3,
  critical: 4,
};

export interface ViewportSpec {
  name: string;
  width: number;
  height: number;
}

export const DEFAULT_VIEWPORTS: Readonly<Record<'desktop' | 'mobile', { readonly width: number; readonly height: number }>> = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
};

export const DEFAULT_THEMES: readonly ThemeMode[] = ['light', 'dark'];

export const DEFAULT_TAGS: readonly string[] = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

export interface A11yViolationFingerprintInput {
  route: string;
  theme: ThemeMode;
  viewport: string;
  ruleId: string;
  target: readonly string[];
}

export interface A11yViolation {
  fingerprint: string;
  route: string;
  theme: ThemeMode;
  viewport: string;
  ruleId: string;
  impact: A11yImpact;
  description: string;
  help: string;
  helpUrl: string;
  tags: string[];
  target: string[];
  htmlSnippet: string;
  failureSummary: string;
}

export interface A11yScanTarget {
  route: string;
  url: string;
  theme: ThemeMode;
  viewport: string;
  width: number;
  height: number;
  /** Rule IDs with a conclusive axe result for this target. Legacy reports omit this list. */
  evaluatedRules?: string[];
  violationCount: number;
  passesCount: number;
  incompleteCount: number;
  durationMs: number;
}

export interface A11yReportSummary {
  totalTargets: number;
  totalViolations: number;
  byImpact: Record<A11yImpact, number>;
  byTheme: Record<ThemeMode, number>;
}

export interface A11yReport {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  generatedAt: string;
  toolVersion: string;
  origin: string;
  routes: string[];
  themes: ThemeMode[];
  viewports: ViewportSpec[];
  tags: string[];
  axeVersion: string;
  browserVersion?: string;
  targets: A11yScanTarget[];
  summary: A11yReportSummary;
  violations: A11yViolation[];
}

export interface A11yBaselineEntry {
  fingerprint: string;
  route: string;
  theme: ThemeMode;
  viewport: string;
  width?: number;
  height?: number;
  ruleId: string;
  impact: A11yImpact;
  target: string[];
  reason?: string;
}

export interface A11yWaiver {
  id?: string;
  fingerprint?: string;
  ruleId?: string;
  route?: string;
  selector?: string;
  reason: string;
  expiresAt?: string;
}

export interface A11yBaseline {
  schemaVersion: typeof BASELINE_SCHEMA_VERSION;
  generatedAt: string;
  entries: A11yBaselineEntry[];
  waivers?: A11yWaiver[];
}

export interface A11yWaivedViolation {
  violation: A11yViolation;
  waiver: A11yWaiver;
}

export interface A11yExpiredWaiver {
  waiver: A11yWaiver;
  expiredAt: string;
  matchedCount: number;
}

export interface A11yComparisonSummary {
  totalCurrent: number;
  newCount: number;
  resolvedCount: number;
  /** Baseline violations whose target dimensions or rule coverage could not be confirmed. */
  unscannedCount?: number;
  persistedCount: number;
  waivedCount: number;
  expiredWaiverCount: number;
  failingNewCount: number;
}

export interface A11yComparison {
  schemaVersion: typeof COMPARISON_SCHEMA_VERSION;
  comparedAt: string;
  passed: boolean;
  failOn: FailOnImpact;
  failOnExpiredWaivers: boolean;
  hasBaseline: boolean;
  origin: string;
  routes: string[];
  themes: ThemeMode[];
  viewports: string[];
  tags: string[];
  summary: A11yComparisonSummary;
  newViolations: A11yViolation[];
  resolvedViolations: A11yBaselineEntry[];
  /** Present when the current report leaves any baseline violation unscanned. */
  unscannedViolations?: A11yBaselineEntry[];
  persistedViolations: A11yViolation[];
  waivedViolations: A11yWaivedViolation[];
  expiredWaivers: A11yExpiredWaiver[];
}

export interface CompareOptions {
  failOn?: FailOnImpact;
  failOnExpiredWaivers?: boolean;
  now?: Date | string;
}
