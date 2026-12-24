# @ihyeon/a11y-gate

SaaS 없이 로컬/CI에서 바로 실행하는 WCAG 2.0/2.1 A/AA 접근성 회귀 게이트 CLI 및 ESM/CJS API입니다. Playwright와 `axe-core`로 라이트/다크 테마 × 데스크톱/모바일 뷰포트 조합을 감사하고, 베이스라인 지문(fingerprint) 비교와 만료 기한이 있는 예외(waiver) 정책을 통해 **신규 회귀**만 CI에서 차단합니다.

> English documentation: [README.md](https://github.com/hyeonse-swing/a11y-gate/blob/main/README.md)

![@ihyeon/a11y-gate 라이트·다크 × 데스크톱·모바일 접근성 회귀 리포트 미리보기](https://raw.githubusercontent.com/hyeonse-swing/a11y-gate/main/docs/assets/a11y-diff-report.png)

## 주요 특징

- **테마 × 뷰포트 매트릭스 자동 감사:** `light`/`dark`(`prefers-color-scheme`) × `desktop`(`1280×800`)/`mobile`(`390×844`) 조합으로 모든 라우트를 검사해 다크 모드 명도 대비 오류와 모바일 접근성 회귀를 놓치지 않습니다.
- **결정적 베이스라인 핑거프린트:** `[route, theme, viewport, ruleId, target.join(' >> ')]`의 SHA-256 앞 16자리 16진수 해시로 각 위반을 식별합니다. 기존 위반을 베이스라인으로 고정하고 신규 회귀만 실패 처리할 수 있습니다.
- **만료형 Waiver 지원:** `fingerprint`, `ruleId`, `route`, `selector` 조건과 `expiresAt` 만료일을 지정할 수 있으며, 기한이 지나면 자동으로 예외가 해제되고 게이트가 실패합니다.
- **무설정 로컬 서버 & 독립 리포트:** 정적 빌드(`--serve ./dist`), 커맨드 서버(`--cmd`), 외부 URL 모두 지원하며 PR 코멘트용 Markdown, JSON, 그리고 스스로도 WCAG 2.1 A/AA를 통과하는 라이트/다크 단일 HTML 리포트를 생성합니다.
- **최소 의존성 & Zero-dep `./core`:** 런타임 의존성은 `playwright`와 `axe-core`만 사용하며, `@ihyeon/a11y-gate/core`는 외부 의존성이 전혀 없는 순수 비교·리포트 모듈입니다.

## 빠른 시작

환경 진단(Node, Playwright, Chromium, `axe-core`):

```bash
npx -y @ihyeon/a11y-gate doctor
```

정적 빌드 감사 및 리포트 생성:

```bash
npx -y @ihyeon/a11y-gate scan \
  --serve ./dist \
  --routes /,/about \
  --out ./a11y-report.json \
  --format html \
  --report-out ./a11y-report.html
```

현재 리포트에서 베이스라인 생성:

```bash
npx -y @ihyeon/a11y-gate baseline ./a11y-report.json --out ./a11y-baseline.json
```

베이스라인 대비 신규 회귀만 검사:

```bash
npx -y @ihyeon/a11y-gate scan \
  --serve ./dist \
  --routes /,/about \
  --baseline ./a11y-baseline.json \
  --fail-on serious \
  --format md
```

브라우저 없이 저장된 JSON 파일 비교:

```bash
npx -y @ihyeon/a11y-gate compare ./a11y-baseline.json ./a11y-current.json \
  --fail-on serious \
  --format html \
  --out ./a11y-diff.html
```

검사 대상의 HTTP 응답이 실패하면 경로와 상태 코드를 표시하고 검사를 종료해요. 베이스라인 위반은 같은 경로·테마·뷰포트 이름·너비·높이에서 해당 규칙의 검사 결과를 확인했을 때만 해결로 집계해요. 선택한 태그에서 빠졌거나 axe가 결과를 확정하지 못한 규칙은 미검사로 표시해요. `unscannedViolations` 목록과 `summary.unscannedCount`에서 확인할 수 있어요. 범위를 좁혀 실행하면 확인할 항목이 남은 상태로 통과할 수 있어요.

새 보고서는 대상별 `evaluatedRules`를 기록해요. 베이스라인도 기록이 있으면 위반별 `width`와 `height`를 남겨요. 기존 파일은 계속 읽을 수 있어요. 같은 위반이 관측되면 기존 위반으로 집계하고, 위반이 보이지 않아도 검사 범위를 확인할 수 없으면 미검사로 남겨요. 이전 검사 보고서가 있으면 베이스라인을 다시 만들어 당시 화면 크기를 복원하고 필요한 사유와 예외를 옮길 수 있어요.

### 종료 코드

- `0`: 통과
- `1`: 게이트 위반(신규 위반 / 만료된 waiver) 또는 런타임·스키마 오류
- `2`: 잘못된 CLI 인자

## 프로그래밍 API

```ts
import { auditUrl, compareReports, renderHtmlReport, runDoctor } from '@ihyeon/a11y-gate';
import { fingerprintViolation, createBaselineFromReport, renderMarkdownReport } from '@ihyeon/a11y-gate/core';
```

## 라이선스

MIT © Hyeonse Im

## 개인정보와 보관

브라우저는 요청한 주소로 이동합니다. 새 보고서에는 쿼리·프래그먼트·페이지 HTML·원래 요소 ID를 넣지 않습니다. 요소 위치는 DOM 구조로 표시하고 프레임이나 섀도 루트는 대체 문구로 표시할 수 있습니다. 정제 후 주소가 겹치는 변형은 따로 검사하세요. 기존 보고서는 비공개로 두고 공유 전 예외 사유를 검토하세요.

주소를 가릴 때는 변형을 구분할 수 있도록 일정한 비교 키를 남깁니다. 반복 방문끼리 연결할 수 있으므로 익명 정보로 간주하지 마세요. 실시간 검사에서는 원래 선택자로 예외를 적용합니다. 파일을 다시 비교할 때는 지문이나 DOM 구조 위치를 사용하세요.
