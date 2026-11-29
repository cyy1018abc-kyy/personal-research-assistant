# Project guidance

This repository contains a conversational-onboarding prototype and implemented Research Core foundations for a personal research assistant. The core includes storage and source ingestion (P2), evidence/snapshot/report pure logic (P3/P4), and an operations/idempotency module (P5); a complete local runtime is not yet available. Start with README.md, CHAT_START.md, PROJECT_MANIFEST.json, and docs/ARCHITECTURE.md. Frozen contract artifacts live under contracts/ and docs/contracts/; versioned design documents live under docs/design/.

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
- Available checks: `node profiles/tools/validate-profile.mjs <profile.json ...>` validates profile structure and cross-field rules; in `research-core/`, `npm install && npm run typecheck && npm test` runs the core checks for codepoint spans, quote hashes, anchors, storage/ingestion, evidence/report logic, and operations/idempotency (requires Node >=23.6, matching research-core/package.json engines). JSON Schema files use Draft 2020-12; ajv-cli does not support that draft, so validate with ajv v8 (`ajv/dist/2020`) when needed. Use checks appropriate to each change and report their limits. For documentation-only updates, validate JSON, repository paths and status consistency; do not report core tests as passed without an actual execution record.

## Publishing

Do not commit personal profiles, private research documents, secrets, local databases, logs, or model files. The sample profile is fictional and contains no active connection.
