# @ihyeon/a11y-gate

Zero-SaaS, local-first WCAG 2.0/2.1 A/AA accessibility regression gate CLI and dual ESM/CJS API. Audit routes across Light/Dark themes and Desktop/Mobile viewports with Playwright and `axe-core`, fingerprint violations against a baseline so only **new** regressions fail CI, enforce expiring waivers, and emit PR-ready Markdown or standalone accessible light/dark HTML reports.

> 한국어 문서는 [README.ko.md](https://github.com/hyeonse-swing/a11y-gate/blob/main/README.ko.md)를 참고하세요.

![@ihyeon/a11y-gate Light/Dark × Desktop/Mobile regression report preview](https://raw.githubusercontent.com/hyeonse-swing/a11y-gate/main/docs/assets/a11y-diff-report.png)

## Why `@ihyeon/a11y-gate`?

- **Theme × Viewport matrix out of the box:** Audits every route across `light` and `dark` (`prefers-color-scheme`) × `desktop` (`1280×800`) and `mobile` (`390×844`) — catching dark-mode contrast failures and mobile layout regressions that single-pass checks miss.
- **Deterministic baseline fingerprinting:** Each violation is fingerprinted with a 16-character SHA-256 hex digest of `[route, theme, viewport, ruleId, target.join(' >> ')]`. Existing issues can be baselined so CI fails only on **new** regressions.
- **Expiring waivers:** Temporarily waive known issues by `fingerprint`, `ruleId`, `route`, or `selector` with an ISO `expiresAt` date. Expired waivers stop suppressing violations and fail the gate automatically.
- **Zero-server CI ergonomics:** Serve a static build (`--serve ./dist`), boot a local app server (`--cmd "npm run start"`), or scan any URL directly. Output PR-ready Markdown, machine-readable JSON, or a standalone light/dark HTML report that itself passes WCAG 2.1 A/AA.
- **Minimal dependencies & zero-dep `./core`:** Only `playwright` and `axe-core` at runtime; `@ihyeon/a11y-gate/core` has **zero** external runtime dependencies for pure fingerprinting, comparison, waiver enforcement, and report rendering.

## Quick Start

Verify Node, Playwright, Chromium, and `axe-core`:

```bash
npx -y @ihyeon/a11y-gate doctor
```

Scan a local static build across `light`/`dark` × `desktop`/`mobile` and save the raw report:

```bash
npx -y @ihyeon/a11y-gate scan \
  --serve ./dist \
  --routes /,/about \
  --out ./a11y-report.json \
  --format html \
  --report-out ./a11y-report.html
```

Create a baseline from an existing scan report:

```bash
npx -y @ihyeon/a11y-gate baseline ./a11y-report.json --out ./a11y-baseline.json
```

Gate subsequent PRs against the baseline (only new regressions >= `--fail-on` or expired waivers fail):

```bash
npx -y @ihyeon/a11y-gate scan \
  --serve ./dist \
  --routes /,/about \
  --baseline ./a11y-baseline.json \
  --fail-on serious \
  --format md
```

Or compare saved JSON files offline without launching a browser:

```bash
npx -y @ihyeon/a11y-gate compare ./a11y-baseline.json ./a11y-current.json \
  --fail-on serious \
  --format html \
  --out ./a11y-diff.html
```

An unsuccessful HTTP response from a scan target stops the scan and shows the route and status. A baseline violation counts as resolved only when the current report confirms the rule at the same route, theme, viewport name, width, and height. Rules outside the selected tags and rules with an incomplete axe result do not establish resolution. Comparisons list baseline violations with unconfirmed coverage under `unscannedViolations` and count them in `summary.unscannedCount`. A focused scan can pass while this list contains outstanding checks.

New reports record `evaluatedRules` per scan target. Baselines record the target's `width` and `height` for each violation when available. Earlier artifacts remain readable. A matching fingerprint still counts as persisted, and absent violations without enough coverage information count as unscanned. If you have the original scan report, regenerate its baseline to recover recorded target sizes and carry over any reasons or waivers you still use.

### Expiring Waivers (`a11y-gate/baseline-1`)

Add a `waivers` array to your baseline JSON to grant time-boxed exceptions:

```json
{
  "schemaVersion": "a11y-gate/baseline-1",
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "entries": [],
  "waivers": [
    {
      "id": "WAIVER-104",
      "ruleId": "color-contrast",
      "route": "/legacy",
      "selector": ".promo-banner",
      "reason": "Tracked in design refresh ticket #420",
      "expiresAt": "2026-06-30"
    }
  ]
}
```

Date-only `expiresAt` values (`YYYY-MM-DD`) remain valid through `23:59:59.999Z` on that UTC date and expire afterward. Pass `--no-fail-on-expired-waivers` to report expired waivers without failing the exit code.

### Exit Codes

- `0`: Passed (no new violations at or above `--fail-on`, and no failing expired waivers)
- `1`: Gate failure (new regression, expired waiver, or runtime/schema error)
- `2`: Invalid CLI arguments

## Programmatic API (ESM & CommonJS)

```ts
import { auditUrl, compareReports, renderHtmlReport, runDoctor } from '@ihyeon/a11y-gate';

// Zero-dependency pure comparison, fingerprinting, and report rendering:
import {
  fingerprintViolation,
  createBaselineFromReport,
  compareReports as compareCore,
  renderMarkdownReport,
} from '@ihyeon/a11y-gate/core';
```

## Requirements & Compatibility

- **Node.js:** `^22.13.0 || ^24.0.0 || >=26.0.0`
- **Browser:** Playwright Chromium (`npx playwright install chromium`)
- **Module Formats:** Dual ESM (`import`) and CommonJS (`require`) with full TypeScript declarations (`@ihyeon/a11y-gate` and `@ihyeon/a11y-gate/core`)

## License

MIT © Hyeonse Im

## Privacy and retention

The browser opens your requested URL. New reports omit the query, fragment, page HTML, and original element IDs. Structural locators identify elements without copying attributes. Frame and shadow-root targets can appear as placeholders. Scan variants separately if they map to the same private report path. Keep older reports private and inspect waiver text before sharing.

A redacted route uses a stable opaque comparison key to keep variants distinct. It is a pseudonym and can still link repeated visits. Selector waivers use the original selectors during a live scan. For saved reports use a fingerprint or the structural locator.
