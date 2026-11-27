# Project guidance

This repository is a design and conversational-onboarding prototype for a personal research assistant. Start with README.md, CHAT_START.md, PROJECT_MANIFEST.json, and docs/ARCHITECTURE.md.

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
- No build or application test command is currently available. Use checks appropriate to actual changes and report their limits.

## Publishing

Do not commit personal profiles, private research documents, secrets, local databases, logs, or model files. The sample profile is fictional and contains no active connection.
