# PulsarScript Documentation

Documentation is organized into five core pillars plus focused task and security guides.

## Core Documentation

1. **[Language Reference Manual](./language-reference.md)** — Strictly normative reference covering syntax, EBNF grammar, types, primitives, side effects, scoping, closures, decorators, error model, limits, Bytecode v4, `.puls.decomp`, and VM hooks. (Formal executable spec: [`SPEC.md`](../SPEC.md).)
2. **[Getting Started & Tutorials](./getting-started.md)** — Mental models, idioms, and step-by-step walkthroughs to learn PulsarScript before reading the spec.
3. **[Standard Library & API Docs](./standard-library.md)** — Complete catalog of all 80 core built-ins, 20 capability-gated host APIs (`vm/hostapi.json`), all 13 `"pulsar:decorators"` exports, and the Go VM & TypeScript interpreter embedding APIs.
4. **[Tooling & Ecosystem Guide](./tooling-and-ecosystem.md)** — Setup and CLI reference for `compile.ts`, `pulsarc`, `vmrun`, REPL, WASM/Script Studio, formatter, linter rules, manifest validation, LSP, VS Code extension, and CI automation.
5. **[Release Notes & Migration Guide](./release-notes-and-migration.md)** — Compatibility policy, release history (`v0.4` → `v1.4`), breaking changes, deprecations, and upgrade playbooks for scripts and Go VM embedders.

## Printable PDFs & Typst Sources

Compiled with Typst from the Markdown manuals above (`bun run scripts/build-typst-docs.ts`):

- **[Complete PulsarScript Handbook (PDF)](./pdf/pulsarscript-handbook.pdf)** ([`.typ`](./typst/pulsarscript-handbook.typ))
- **[Getting Started & Tutorials (PDF)](./pdf/getting-started.pdf)** ([`.typ`](./typst/getting-started.typ))
- **[Language Reference Manual (PDF)](./pdf/language-reference.pdf)** ([`.typ`](./typst/language-reference.typ))
- **[Standard Library & API Docs (PDF)](./pdf/standard-library.pdf)** ([`.typ`](./typst/standard-library.typ))
- **[Tooling & Ecosystem Guide (PDF)](./pdf/tooling-and-ecosystem.pdf)** ([`.typ`](./typst/tooling-and-ecosystem.typ))
- **[Release Notes & Migration Guide (PDF)](./pdf/release-notes-and-migration.pdf)** ([`.typ`](./typst/release-notes-and-migration.typ))

## Focused Guides & References

- **[Build Your First PulsarOS App: Disk Peek](./first-app-guide.md)** — End-to-end multi-file app with `AppManifest.json`, UI SDK, linting, and WASM testing.
- **[Decorators Guide](./decorators-guide.md)** — `@handler`, `@on`, `@deprecated`, `"pulsar:decorators"`, and authoring custom decorator libraries.
- **[Security & Threat Model](./security.md)** — Sandboxing, capability boundaries, resource caps, and safe embedding guidance.
- **[Error Reference](./errors.md)** — Diagnostics, line/column maps, stack traces, and troubleshooting.
- **[AI Coding Agent Guide](./ai-guide.md)** — Concise rules and idioms for generating valid PulsarScript.
- **[Benchmarks](./benchmarks.md)** — VM performance baselines and methodology.
- **[Bootstrapping & Evolution](./bootstrapping-and-evolution.md)** — Self-hosted compiler architecture notes.
- **[REPL Guide](../REPL.md)** — Interactive shell reference.
- **[Error Reporting](../ERROR_REPORTING.md)** — Source-context error formatter notes.
- **[Quick Reference](../QUICK_REFERENCE.md)** — Compact syntax cheat sheet.
