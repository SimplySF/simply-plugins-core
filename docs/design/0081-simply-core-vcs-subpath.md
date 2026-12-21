# 0081 — `simply-core` VCS subpath

**Status:** Implemented ([#359](https://github.com/SimplySF/simply-plugins-core/pull/359))
**Package:** `packages/simply-core`; callers in `packages/simply-cicd-core` and `packages/simply-project-core`
**Date:** 2026-12-21

## Problem

[0079](0079-core-boundary-cleanup.md) step 3 is to take VCS registration off the `simply-core` root
import. `src/index.ts` ends with `export * from './vcs/index.js'`. That module constructs the
registry side effect itself:

```ts
registerVcsProvider('gitlab', (options) => new GitLabProvider(options));
registerVcsProvider('github', (options) => new GitHubProvider(options));
```

`gitlab.ts` imports `GitLabClient` from `@simplysf/simply-gitlab-core`. Any import of
`@simplysf/simply-core` loads that client, including a caller that only wanted `queryRecords` or
the CSV writer. `package.json` publishes one entry, `"./lib/index.js"`.

Counted on 2026-12-21 against `main` at `6eaae3b`. `@simplysf/simply-core` is 1.13.5.
`@simplysf/simply-cicd-core` is 0.24.0.

Runtime imports of the VCS registry from `@simplysf/simply-core`:

| Caller                                                  | Names                                                             |
| ------------------------------------------------------- | ----------------------------------------------------------------- |
| `simply-cicd-core/src/vcs/index.ts`                     | re-exports the registry, both provider classes, and the VCS types |
| `simply-cicd-core/src/happySoup/createReleaseBranch.ts` | `createVcsProvider`                                               |
| `simply-project-core/src/release/releaseVcs.ts`         | `createVcsProvider`                                               |

Type-only imports of `VcsProvider` or `VcsProjectRef` are in `simply-project-core`
`createRelease.ts` and its test. `simply-project-init-core` imports only `VcsProviderKind`.

A scan of `simply-plugins` on the same day found no import of `createVcsProvider`,
`listVcsProviderKinds`, `registerVcsProvider`, `GitHubProvider`, or `GitLabProvider` from
`@simplysf/simply-core`. `@simplysf/simply-cicd` imports those names from
`@simplysf/simply-cicd-core`. `@simplysf/simply-project` imports `VCS_PROVIDER_KINDS` and
`VcsProviderKind` from `@simplysf/simply-core`. Those two names come from
`src/config/providerKinds.ts`, which does not load the registry. The plugin tests that call
`vi.importActual('@simplysf/simply-core')` mock query and CSV helpers.

`setup/setupSession` has two callers outside `simply-core`: `simply-settings-core` re-exports
`openSetupSession` and `SetupSession`, and `simply-package-core` calls `openSetupSession` from
`installedPackageComponents.ts`. It stays on the root.

## Decision

Publish `@simplysf/simply-core/vcs`. Stop re-exporting `./vcs/index.js` from the root. Importing
the subpath registers GitHub and GitLab, the same side effect the root import has today.
Importing the root does not load `./vcs/index.js` and does not load
`@simplysf/simply-gitlab-core`.

This removes public root exports, so it is a major release of `@simplysf/simply-core`.
`@simplysf/simply-cicd` does not change: `simply-cicd-core` keeps re-exporting the VCS names from
its own root and from `@simplysf/simply-cicd-core/vcs`, and that barrel imports
`@simplysf/simply-core/vcs`.

The root keeps `VCS_PROVIDER_KINDS` and `VcsProviderKind`. `queryRecords`, the CSV writer,
`readSfdxProject`, `loadSfDevRc`, and `setupSession` stay on the root.

`package.json` `exports` becomes a map. The current string export has no `types` condition.
The map adds one, matching `simply-cicd-core`:

| Subpath                     | Entry                                          |
| --------------------------- | ---------------------------------------------- |
| `@simplysf/simply-core`     | `lib/index.js`, types `lib/index.d.ts`         |
| `@simplysf/simply-core/vcs` | `lib/vcs/index.js`, types `lib/vcs/index.d.ts` |

In-repo callers switch in the same change:

| File                                                                 | Import                                                                                        |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `simply-cicd-core/src/vcs/index.ts`                                  | `@simplysf/simply-core/vcs`                                                                   |
| `simply-cicd-core/src/happySoup/createReleaseBranch.ts`              | `createVcsProvider` from the subpath; `loadSfDevRc` and `resolveVcsSettings` stay on the root |
| `simply-project-core/src/release/releaseVcs.ts`                      | same split                                                                                    |
| `simply-project-core` `VcsProvider` and `VcsProjectRef` type imports | `@simplysf/simply-core/vcs`                                                                   |

`simply-core` has no `test/index.test.ts` today. This change adds one that pins the root runtime
keys, and a test that importing the root does not register a provider. Importing `/vcs` still
makes `createVcsProvider('gitlab', …)` and `createVcsProvider('github', …)` return the built-in
classes.

The README and `site/src/content/docs/guides/simply-core.md` show the VCS example as a subpath
import. The docs-site TypeDoc config stays on `src/index.ts`. The VCS names leave the root API
reference. The guide names the subpath. [0080](0080-cicd-core-subpath-exports.md) already found
that several TypeDoc entry points for one package drop the module pages.

No `simply-plugins` change. Steps 4 and 5 stay in their own docs.

## Behavior

| Import                                                            | Result                                                                                                    |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `@simplysf/simply-core`                                           | Query, CSV, project, config, and Setup names. No `createVcsProvider`. Does not register GitHub or GitLab. |
| `@simplysf/simply-core/vcs`                                       | The current `vcs/` exports. Importing it registers the built-in providers.                                |
| `@simplysf/simply-cicd-core` and `@simplysf/simply-cicd-core/vcs` | Same VCS names as today.                                                                                  |
| `VCS_PROVIDER_KINDS` from the `simply-core` root                  | Unchanged. `simply-project` keeps compiling.                                                              |

`createVcsProvider` stays synchronous. A caller that imports only the root and then calls
`createVcsProvider` no longer compiles against this package. That is the break.

## Alternatives considered

**Keep the VCS names on the root and register on first `createVcsProvider`.** Rejected. The root
would still `export *` from `vcs/index.ts`, and that module imports `GitLabProvider`. The root
import would still load `simply-gitlab-core`. Making `createVcsProvider` async would be a second
break, and `listVcsProviderKinds()` is called while `simply-cicd` defines its flags, before any
provider is created.

**Add the subpath and leave the root re-export in place.** Rejected. That is the step 2 shape,
and it does not meet step 3. A root import would still register providers and load the GitLab
client.

**Move `setupSession` off the root in the same change.** Rejected. Two packages call it, and
importing it does not register a VCS provider. Moving it would break `simply-settings-core` and
`simply-package-core` without fixing the GitLab load.

**Switch `simply-plugins` in this change.** Rejected. The plugin does not import the VCS registry
from `simply-core`. `simply-cicd-core` continues to publish those names.

## Implementation plan

1. Replace the root `export * from './vcs/index.js'` with nothing. Leave `providerKinds` on the
   root.
2. Change `package.json` `exports` to the map above.
3. Point the in-repo imports in the Decision table at `@simplysf/simply-core/vcs`.
4. Add the root export-key test and the registration test.
5. Update the `simply-core` README and the docs-site guide.
6. Bump `@simplysf/simply-core` as a major in the normal release, not in this change. Packages
   that depend on `workspace:^1.13.5` pick up the new major when that release lands.

## Testing

- Importing `@simplysf/simply-core` leaves `listVcsProviderKinds()` empty, and the root module
  does not export `createVcsProvider`.
- Importing `@simplysf/simply-core/vcs` registers `github` and `gitlab`.
- `pnpm --filter @simplysf/simply-core test`, and the tests of `simply-cicd-core` and
  `simply-project-core`.
- Docs site build, so the guide's subpath import resolves.

## Open questions

None. The inventory above is the check 0079 asked for before removing the root re-export.
