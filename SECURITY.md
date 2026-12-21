# Security Policy

## Supported Versions

Security fixes are released on the latest `0.x` line of `@ihyeon/a11y-gate`.

## Built-in Safeguards

- **Local Static Server (`--serve`):** Binds strictly to `127.0.0.1` and verifies canonical `realpath` containment under the served directory to block path traversal and symlink escapes.
- **XSS-Safe HTML Reports:** All dynamic strings (routes, selectors, HTML snippets, failure summaries, waiver reasons) are HTML-escaped before rendering standalone HTML reports, and rule documentation links are restricted to `http://` / `https://`. No external scripts, fonts, or stylesheets are loaded.
- **No Telemetry or Remote Upload:** Audits, baselines, waivers, and reports stay strictly local on disk or stdout.

## Reporting a Vulnerability

Please report security issues privately via [GitHub Security Advisories](https://github.com/hyeonse-swing/a11y-gate/security/advisories/new).
