# ArchPilot repository instructions

## Before frontend work

Read the current requirements in `docs/PRD.md`, `docs/ui-ux-design.md` and the relevant product backlog tasks. For every UI change, read the design foundation files in this order:

1. `docs/design/DESIGN_SYSTEM.md` — semantic tokens, themes, and visual identity.
2. `docs/design/UI_REFERENCES.md` — primary references and when to use them.
3. `docs/design/COMPONENT_GUIDELINES.md` — current components, reuse rules, and code conventions.
4. `docs/design/UX_PATTERNS.md` — shell, Studio, states, and engineering workflows.
5. `docs/design/design-decisions.md` — recorded decisions and scope boundaries.

`docs/` is intentionally local and ignored. Keep specifications, reports, and raw research local; do not force-add them or `.local/`, environment files, or secrets. If the local specifications are unavailable, use the source-backed design foundation below and call out missing context before making a substantial UI decision.

## Frontend foundation

- Keep Next.js App Router, React, TypeScript, React Flow and ELK. Evaluate compatibility and reuse existing primitives before introducing a library or changing the framework.
- Reuse `apps/web/app/design-system/` (`tokens.css`, `primitives.css`, `components.tsx`, `theme.tsx`, `resource-icon.tsx`, `canvas-metrics.ts`). Use semantic CSS variables for all shared appearance and preserve both themes. Native labeled controls and semantics are the default.
- Base enterprise navigation, resource management, forms, tables, validation and states on [Cloudscape](https://cloudscape.design/), [components](https://cloudscape.design/components/), [patterns](https://cloudscape.design/patterns/), and [foundation](https://cloudscape.design/foundation/).
- Draw architectural workflow inspiration from [Brainboard](https://www.brainboard.co/features/smart-cloud-designer) and [its documentation](https://docs.brainboard.co/), with [React Flow examples](https://reactflow.dev/examples) and [components](https://reactflow.dev/api-reference/components) as implementation references. Preserve a distinctive ArchPilot identity.
- Use [official AWS architecture icons](https://aws.amazon.com/architecture/icons/) via `ResourceIcon`, with assets and provenance in `apps/web/public/aws-icons/`. Keep unsupported/logical resource symbols neutral and labeled. Never infer deployment status from a resource icon.
- Preserve the project/Region/revision context, draft safety, cost estimate provenance, validation and user input. Require confirmation before destructive or infrastructure-changing actions; AI proposals are reviewed before application. Add only modules authorized by the PRD/backlog.
- Keep the desktop Studio canvas spatially usable. Keyboard equivalents for add/connect/select, readable focus, responsive inspector/library, and text status labels are required for new UI. Avoid page-specific style systems or unrequested screen redesigns.
- Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and relevant build/Playwright smoke checks. Check light/dark colors, focus, narrow layout and AWS icon accuracy when changing shared appearance. Record significant design decisions under `docs/design/`.

## Workflow

Local-first: use bundled pricing, PostgreSQL, Floci and Ollama according to the existing project profiles. Avoid real AWS provisioning or paid inference unless explicitly authorized. Keep graph/API contracts, validation, ownership, and versioning working. Follow the current sprint backlog and document actual verification results locally.
