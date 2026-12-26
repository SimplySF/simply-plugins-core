# 0080 — Subpath exports for `simply-cicd-core`

**Status:** Implemented ([#364](https://github.com/SimplySF/simply-plugins-core/pull/364)). First shipped in
[#358](https://github.com/SimplySF/simply-plugins-core/pull/358) and backed out in
[#361](https://github.com/SimplySF/simply-plugins-core/pull/361).
**Package:** `packages/simply-cicd-core`
**Date:** 2026-12-21

## Problem

[0079](0079-core-boundary-cleanup.md) step 2 is to stop widening the `simply-cicd-core` root barrel.
Today `package.json` exports one entry, `"."`, and `src/index.ts` re-exports 67 modules: ALM, VCS,
the shared kernel, build, deploy, notify, happy-soup, schemas, sfdx-dependabot, `exec/sfCli`, and
`flags/env`. A caller that wants `createAlmProvider` loads that whole graph.

The only consumer in the sibling repo is `@simplysf/simply-cicd` (`simply-plugins`, dependency
`^0.17.0`). Every import there is from the package root. A scan of `packages/simply-cicd` on
2026-12-21 found 72 imported symbols. `logger` is one of them, in the build and notify commands.
`runSf`, `runSfJson`, and the `git.ts` helpers are not imported by the plugin. Tests mock the root
specifier `@simplysf/simply-cicd-core`.

Removing a root export is a breaking change. The package's own `src/index.ts` says so, and the
plugin imports `logger` from that root today. 0079 left the break undecided until this inventory.

## Decision

Add subpath exports. Leave the root barrel exactly as it is, including `logger`, `git`, and
`exec/sfCli`. This is a minor release. `@simplysf/simply-cicd` does not change in this step: its
root imports and its `vi.mock('@simplysf/simply-cicd-core')` calls keep working.

New exports land on a subpath, and the root barrel gains the same name in the same change, so the
root stays a complete index. A later major can stop re-exporting the kernel helpers. That major is
not this doc.

Subpaths use the source folder name, so the mapping stays mechanical:

| Subpath                                     | Entry                                                                                          | Re-exports                                                                                                                                                      |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@simplysf/simply-cicd-core/alm`            | `src/alm/index.ts` (already a barrel; importing it still registers the built-in ALM providers) | the current `alm/` exports                                                                                                                                      |
| `@simplysf/simply-cicd-core/vcs`            | `src/vcs/index.ts` (already a barrel; re-exports `simply-core`'s VCS registry)                 | the current `vcs/` exports                                                                                                                                      |
| `@simplysf/simply-cicd-core/build`          | new `src/build/index.ts`                                                                       | every module `src/index.ts` currently re-exports from `build/`                                                                                                  |
| `@simplysf/simply-cicd-core/deploy`         | new `src/deploy/index.ts`                                                                      | the `deploy/` modules the root already exports                                                                                                                  |
| `@simplysf/simply-cicd-core/notify`         | new `src/notify/index.ts`                                                                      | the `notify/` modules the root already exports                                                                                                                  |
| `@simplysf/simply-cicd-core/happySoup`      | new `src/happySoup/index.ts`                                                                   | the `happySoup/` modules the root already exports                                                                                                               |
| `@simplysf/simply-cicd-core/sfdxDependabot` | new `src/sfdxDependabot/index.ts`                                                              | `dependabotRun` and `updater`                                                                                                                                   |
| `@simplysf/simply-cicd-core/schemas`        | new `src/schemas/index.ts`                                                                     | the three schema modules                                                                                                                                        |
| `@simplysf/simply-cicd-core/kernel`         | new `src/kernel.ts`                                                                            | `cicdEnvVars`, `env`, `errorSource`, `git`, `logger`, `sfApex`, `sfAuth`, `sfConfig`, `sfDeploy`, `sfOrg`, `sfPackages`, `sfPlugins`, `exec/sfCli`, `flags/env` |

`src/index.ts` stays the root public API and keeps its export-key test. It may switch to
`export *` from the new barrels only if `test/index.test.ts` still sees the same key list.

These files stay internal, because the root does not export them today: `deploy/mergeRequestBase.ts`,
`resolveOrg.ts`, `config/defaultDeploymentPlugins.ts`, `config/trustedPlugins.ts`,
`happySoup/mergeability.ts`, `happySoup/branches.ts`.

A subpath limits the modules Node loads. It does not shrink the install. `package.json`
dependencies stay as they are.

## Behavior

| Import                                                                   | Result                                                                                                                        |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `@simplysf/simply-cicd-core`                                             | Same names as today. `simply-cicd` needs no change.                                                                           |
| `@simplysf/simply-cicd-core/alm`                                         | ALM providers and types. Does not export `logger` or `deployProject`.                                                         |
| `@simplysf/simply-cicd-core/build`                                       | Build-stage functions and types. Does not export `logger`. A build caller that wants the logger imports `kernel` or the root. |
| `@simplysf/simply-cicd-core/kernel`                                      | `logger`, `runSf`, `runSfJson`, and the other kernel modules listed above.                                                    |
| Any other subpath in the table                                           | The names that slice's root re-exports already publish.                                                                       |
| A path not in the table, such as `@simplysf/simply-cicd-core/lib/git.js` | Still blocked. `exports` already hides unpublished paths.                                                                     |

Importing `/alm` or `/vcs` still registers the built-in providers, same as the root does today.

## Alternatives considered

**Drop `logger`, `git`, and `runSf` from the root in this change.** Rejected. `simply-cicd` imports
`logger` from the root in the build and notify commands. That is a break, and it belongs in the
plugin repo's own change, after this package publishes the subpaths.

**Subpaths only, and stop adding names to the root immediately.** Rejected for this step. The root
is the contract `simply-cicd` compiles against. Splitting "new name on a subpath" from "root stays
complete" would make the next feature release a silent break for anyone who imports the root.

**Kebab-case subpaths (`happy-soup`, `sfdx-dependabot`).** Rejected. The folders are `happySoup`
and `sfdxDependabot`. Matching the folder keeps the export map readable next to `src/`.

**One subpath per file.** Rejected. The folders are the seams 0079 named. Per-file exports would
publish internal helpers the root does not export today.

**Move `simply-cicd` onto the subpaths in the same change.** Rejected. The repos release
separately. The plugin can switch after this version is on npm. Until then the root remains valid.

## Implementation plan

1. Add the missing barrels listed in the Decision table. Each barrel re-exports only modules
   `src/index.ts` already exports from that folder.
2. Add the subpath entries to `packages/simply-cicd-core/package.json` `exports`, each with
   `types` and `default` pointing at `lib/`.
3. Leave the root key list unchanged. If `src/index.ts` is rewritten to re-export the barrels,
   `test/index.test.ts` must pass without editing the expected key list.
4. Add `test/subpaths.test.ts`: each subpath resolves, a representative export is present, and
   `/build` and `/alm` do not export `logger`.
5. Update `packages/simply-cicd-core/README.md` so the API section names the subpaths and still
   says the root exports every name. Add one subpath import to
   `site/src/content/docs/guides/simply-cicd-core.md`.
6. Point the docs-site TypeDoc config at the subpath entries as well as `src/index.ts`, so the
   published slices show up in the API reference. If starlight-typedoc cannot take several entry
   points for one package without colliding sidebars, document the subpaths in the README and the
   guide only, and record that limit in this doc before merging.

   Tried on 2026-12-21. Several entry points made TypeDoc treat each subpath as a module of
   re-exports. With the site's `readme: 'none'`, starlight-typedoc deletes those module
   `README.md` files, and the generated package readme still links to them. The links for
   `happySoup` and `sfdxDependabot` were also lowercased (`happysoup`, `sfdxdependabot`), which
   would 404 on GitHub Pages even if the files were kept. The API reference stays on
   `src/index.ts`. The README and the guide name the subpaths.

No `simply-plugins` change. No removal from `src/index.ts`.

## Testing

- `test/index.test.ts` keeps the current root key list.
- `test/subpaths.test.ts` imports each subpath from `src/` and checks the rules in Behavior.
- `pnpm --filter @simplysf/simply-cicd-core test` and the package build.
- Docs site build, so the new guide import and any new API pages resolve.

## Open questions

- **TypeDoc and several entry points.** Tried, and the fallback in the implementation plan is what
  shipped. The API reference documents the root barrel. The subpaths are named in the package
  README and the guide.
- **When `simply-cicd` switches its imports.** After this package is published. That change lives
  in `simply-plugins` and updates the `vi.mock` specifier in the same files it switches.
