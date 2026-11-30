# Project guidance

This repository contains a conversational-onboarding prototype and a Research Core for a personal research assistant. The core includes storage and source ingestion, evidence/snapshot/report logic with storage wiring, an operations/idempotency module, and a plan executor that turns a JSON research plan into a cited Markdown report draft; there is no chat-host integration or local runtime yet. Start with README.md, CHAT_START.md, PROJECT_MANIFEST.json, and docs/ARCHITECTURE.md. Frozen contract artifacts live under contracts/ and docs/contracts/; versioned design documents live under docs/design/.

## Scope

- Preserve the distinction between profile generation, a conversation trial, and a running local instance.
- Do not claim an adapter, installer, runtime, schema, or integration exists unless it is implemented and checked.
- Keep profile preferences separate from credentials, runtime bindings, and effective permissions.
- Keep evidence requirements: citations, explicit inference, scope conditions, and visible information gaps.
- Do not introduce executable setup steps or infrastructure merely to edit documentation.

## Documentation and fixtures

- User-facing documentation is primarily Chinese; code identifiers may be English.
- Resolve relative file links and manifest paths against the repository.
- JSON examples must parse. A profile's primary workflow must be enabled; unbound examples must not claim a running instance.
- Starter materials are fictional, project-authored examples. Keep them clearly labeled and avoid factual claims about real products.
- Available checks: `node profiles/tools/validate-profile.mjs <profile.json ...>` validates profile structure and cross-field rules; in `research-core/`, `npm install && npm run typecheck && npm test` runs the core checks for codepoint spans, quote hashes, anchors, storage/ingestion, evidence/report logic, and operations/idempotency (requires Node >=22.18, matching research-core/package.json engines); `npm run report -- fixtures/starter-comparison.plan.json` runs the end-to-end plan executor on the public sample and exits non-zero if the artifact check finds problems. JSON Schema files use Draft 2020-12; ajv-cli does not support that draft, so validate with ajv v8 (`ajv/dist/2020`) when needed. Use checks appropriate to each change and report their limits. For documentation-only updates, validate JSON, repository paths and status consistency; do not report core tests as passed without an actual execution record.

## Status maintenance

Implementation status lives in exactly two places: `PROJECT_MANIFEST.json` (machine-readable) and the “当前实现状态” section of `docs/ARCHITECTURE.md` (human summary). Other documents link there instead of restating status. Update both when a change alters what is implemented or when checks are re-run; record the date, Node version, commands and results.

## Publishing

Do not commit personal profiles, private research documents, secrets, local databases, logs, or model files. The sample profile is fictional and contains no active connection.
