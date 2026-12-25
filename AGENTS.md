# Agent Guidelines

Bundle-specific rules for `@miorin/dsh-workspace-default-preset`, supplementing the enclosing workspace `AGENTS.md`,
`AGENTS.local.md`, `plugins/AGENTS.md`, and `.agents/skills/`.

## Documentation and locales

- Read [DESIGN.md](DESIGN.md) before changing product behavior, and index implementation notes
  and verification records in [docs/README.md](docs/README.md).
- Screenshots are defined in `scripts/shots.mts`; refresh them with `npx @miorin/dsh-plugin-shots --write`.

## Structure and boundaries

- Keep the plugin row id stable.
- Read the header of `src/client/index.ts` before changing it.
  The build adds the `window.__ModuleLoader__` envelope; the source exports only `inject` and `apply`.
- Keep artifact filenames and import specifiers stable, because the package exports and tests name them.
- `scripts/build.mts` extends the shared template with a private `src/lib/*.ts → lib/*.js` target;
  keep it when syncing the template.
- Import DSH packages as types only.
  The one runtime exception is the optional module-table probe for `@deepseek-ai/dsh-client-ui-primitives`.
