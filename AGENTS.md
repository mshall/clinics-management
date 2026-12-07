# Agents

<!-- kiorex-handoff:begin -->
## Kiorex and Kiorly: read the workspace handoff first
- Start with `_docs/LLM_HANDOFF.md` in the workspace repo `mshall/kiorex-workspace` (canonical handoff), then its `AGENT_ONBOARDING_PROMPT.md`, and the engine, event and flow registries in `platform/traceability/`. Founder canvas decisions: workspace `_docs/founder-approvals/DECISIONS.json` (CM01–CM41 approved; flags stay OFF until a per-org gate).
- This repo: Kiorly Clinic (+ Nurse). Tip `main`/`kiorex` carry CM11 pre-arrival and CM12 waiting-room lanes behind OFF flags. Changes go to BOTH `main` and `kiorex`; a push to `main` deploys to the live pilot unless the message has `[skip ci]`. Other verticals use **Deploy to kx-test** GitHub Actions after CI (see workspace `_docs/environments/GITHUB_ACTIONS_KX_TEST_DEPLOY.md`); prefer Actions over laptop docker/deploy waits. Test: `npm run typecheck`, `npm run test:unit`, `npm run test:integration -w apps/api` (private DB and ports 3010/5174).
- Rules: no deploy, no real credentials or PHI, providers stay mock, never touch Dr Ahmed's live data, additive migrations, evidence labels only (BUILT, FIXTURE_TESTED, DEPLOYED, UNVERIFIED...), fetch and rebase before pushing, never force-push.
<!-- kiorex-handoff:end -->
