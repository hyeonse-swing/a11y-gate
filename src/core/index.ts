export * from './types.js';
export {
  compareReports,
  createBaselineFromReport,
  fingerprintViolation,
  impactMeetsThreshold,
  isWaiverExpired,
  matchesWaiver,
  normalizeImpact,
  normalizeRoute,
  parseBaselineJson,
  parseFailOn,
  parseReportJson,
  parseThemes,
  parseViewportSpecs,
} from './compare.js';
export { renderHtmlReport, renderMarkdownReport } from './report.js';
