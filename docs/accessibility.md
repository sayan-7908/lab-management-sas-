# Phase 7 Accessibility and Responsive QA

Target: **WCAG 2.1 Level AA** for the application UI. Phase 7 added automated accessibility checks with `@axe-core/playwright` (WCAG 2.1 A/AA rules) and responsive E2E coverage across mobile, tablet, laptop, and desktop viewports, and fixed the issues those checks uncovered.

## 1. Implemented accessibility improvements

- **Color contrast (WCAG 1.4.3):** semantic tokens in `src/app/globals.css` were adjusted for ≥ 4.5:1 normal-text contrast on background/card/muted surfaces in both light and dark themes:
  - Light theme: darker `--muted-foreground`, stronger `--destructive`/`--success`/`--warning`/`--info`.
  - Dark theme: brighter primary text/icon color (`--primary: oklch(0.7 0.18 277.117)`) with dark `--primary-foreground` on solid controls; `--destructive-strong` for destructive text on tinted backgrounds; dark-mode warning/destructive foregrounds adjusted.
  - `badge.tsx` warning variant uses `text-warning` instead of low-contrast `text-warning-foreground`; `alert.tsx`, `badge.tsx`, and `search/page.tsx` use `text-destructive-strong` where destructive text sits on tinted surfaces.
- **Accessible names and menus:** the account menu trigger (`src/components/layout/user-menu.tsx`) no longer uses a conflicting `aria-label`; it includes visible identity text plus an `sr-only` suffix (`<name> — open account menu`) so its accessible name is meaningful and unambiguous.
- **Keyboard access:** horizontal table scroll containers (`TableShell` in `src/components/admin/list-controls.tsx`) are focusable (`tabIndex={0}`) with a visible focus ring so keyboard users can scroll wide tables (WCAG 2.1.1). The existing skip link moves focus to `#main-content`; the coding workspace split-pane separator supports arrow/Home/End keys; mobile navigation uses an accessible dialog/sheet.
- **Focus management and form errors:** login fields have associated labels, `aria-invalid`, and `aria-describedby` validation messages; keyboard submission works. Focus-visible styles are preserved.
- **Reduced motion (WCAG 2.3.3 / 2.2.2):** `prefers-reduced-motion: reduce` CSS disables/reduces animations, transitions, and smooth scrolling; authenticated and anonymous pages respect the preference.
- **Responsive layouts:** existing responsive shells/tabs were verified for horizontal overflow at mobile, tablet, laptop, and desktop widths.

## 2. Automated checks

Tooling: `@playwright/test` + `@axe-core/playwright` (`expectNoAxeViolations` in `tests/e2e/support.ts`, tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`; details in that helper). Run with:

```powershell
$env:ALLOW_INSECURE_LOCAL_HTTP="true"
$env:E2E_REDIS_URL="redis://127.0.0.1:6380"
npm run test:e2e
```

The suite runs against a production build with a local test database, Redis, real worker code, and a mock Judge0 server.

### Accessibility specs (`tests/e2e/accessibility.spec.ts`, 7 tests)

1. Login page has no automated WCAG 2.1 A/AA violations.
2. Login labels, invalid state, `aria-invalid`/`aria-describedby`, and keyboard submission are operable.
3. Reduced-motion preference disables animations/transitions and smooth scroll.
4. Student dashboard, problem list, and coding workspace page have no automated violations (the third-party `.monaco-editor` subtree is excluded from the axe scan; surrounding application chrome and controls are audited).
5. Keyboard users can focus the visible “Skip to main content” link and move focus to `#main-content`.
6. Dark theme (system `prefers-color-scheme: dark`) on student dashboard and admin analytics has no automated violations.
7. Teacher gradebook, admin dashboard, and admin analytics have no automated violations.

### Responsive specs

- `tests/e2e/responsive.spec.ts` (4 tests, desktop Chromium):
  - Student dashboard, assignments, and coding workspace at **tablet 768×1024** (tabs + Monaco), **laptop 1366×768**, and **desktop 1920×1080** have no horizontal overflow; the desktop/laptop split-pane separator is keyboard-resizable via `ArrowRight` and changes `aria-valuenow`.
  - Admin dashboard/leaderboards and teacher grades/analytics shells fit a laptop viewport without horizontal scrolling.
- `tests/e2e/responsive.mobile.spec.ts` (2 tests, `chromium-mobile` Pixel 7 emulation):
  - Mobile navigation sheet opens as an accessible dialog, navigates to assignments/workspace, workspace tabs (Problem/Code/Results) work, Monaco loads, no horizontal overflow, and application surfaces have no axe violations (Monaco excluded as above).
  - Mobile login remains usable at an on-screen-keyboard-sized viewport (393×659), shows a generic invalid-credentials error, no horizontal overflow, no axe violations.

## 3. Full verification evidence (2026-12-26)

`npm run test:e2e` on 2026-12-26 after the final dependency overrides: **26 tests passed** (3 auth setup, 7 accessibility, 4 security, 5 RBAC, 4 responsive desktop, 1 full student-to-submission-to-grade flow, 2 mobile), 0 failed, 0 skipped. Run time ~1.1–1.3 minutes. Earlier runs before the dependency overrides also passed 26/26. The E2E suite uses the mock Judge0 server for execution plumbing; it is not real Judge0 sandbox evidence.

## 4. Scope and limitations

- Automated axe checks catch many WCAG 2.1 A/AA issues (contrast, labels, names, landmarks, ARIA validity, document structure) but **do not prove full WCAG conformance**. A manual screen-reader/keyboard-only audit (NVDA/JAWS/VoiceOver) and human evaluation of focus order, reading order, error recovery, and content quality were not performed.
- The embedded Monaco Editor is a third-party component with its own accessibility implementation and is excluded from the automated axe scan body; surrounding application UI and controls are scanned. Keyboard editing inside Monaco was exercised via the E2E flow, not audited as a standalone WCAG conformance claim.
- Responsive tests use Chromium desktop and Pixel 7 device emulation, not physical iOS/Android devices or other browser engines. Viewports verified: 393×659, 768×1024, 1366×768, 1920×1080, plus default desktop/mobile device profiles.
- Accessibility checks cover representative pages listed above, not every route in the application; shared layout/component fixes apply broadly, but an exhaustive screen-by-screen manual audit remains recommended before public-sector procurement or formal conformance statements.
