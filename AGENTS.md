# Agent instructions
- Inspect existing architecture, requirements and tests before editing.
- Preserve existing behavior unless explicitly requested otherwise.
- Keep changes small; separate domain logic, I/O and provider integrations when useful.
- Never commit secrets or real personal data. Validate inputs and enforce authorization server-side.
- Run relevant tests, lint and build; report exact commands and results, including skipped checks.
- Distinguish mock behavior from production behavior and AI-generated work from human learning.
- Document significant decisions, risks, migrations and rollback steps. Do not claim unverified success.
- Ask before destructive, costly or sensitive actions. Do not merge or deploy without authorization.

## Zamen-specific constraints
- Preserve Arabic RTL, editorial identity, saved articles and existing data providers.
- Keep app.js asset query version synchronized with sw.js when changing application code.
- Reference: https://github.com/NaifHarb/engineering-playbook
