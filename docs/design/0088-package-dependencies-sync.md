# 0088 — `syncPackageDependencies`

**Status:** Implemented (core); plugin pending
**Package:** `packages/simply-package-core`
**Date:** 2026-12-27

## Problem

Projects that should use the same package versions are kept in line by copying dependency entries and
aliases between `sfdx-project.json` files by hand. `simply-plugins`' design 0084 adds
`sf simply package dependencies sync` for this, and holds the full behavior: matching rules, what
changes, conflicts, and errors. This doc covers the library side.

## Decision

`simply-package-core` gains one function, `syncPackageDependencies(options)`. It reads the source
project from a local folder or a git URL, plans the change, and writes the target's
`sfdx-project.json`. It needs no org.

- `src/projectSource.ts` reads the source. For a git URL it fetches one commit, without file contents,
  into a temporary bare repository and reads only the project file.
- `src/packageDependenciesSync.ts` holds the planner, a pure function over two parsed projects, and the
  exported function around it.
- `src/jsonFormat.ts` is the "write JSON in the file's own style" code that `registerUnlockedPackage`
  already had, moved so both can use it.

Only `syncPackageDependencies` and its types are exported. The planner and the source reader stay
internal until something needs them.

## Alternatives considered

- **`simply-core`'s VCS providers.** They need a token even for a public repository, and cover only
  GitHub and GitLab. `git` works with any host and the user's existing login, as `clonePackageDependencies` does.
- **`SfdxProjectService.applyChanges`.** It can't add or remove entries, ignores `branch`, and deletes an
  old alias even when another entry still uses it.
- **`simply-core`'s shared git runner.** This package's own runner also refuses `ext::` URLs and keeps ssh
  from prompting, which a URL typed on a command line needs too.

## Testing

The planner is tested on in-memory projects. Reading is tested with real `git` against a throwaway
repository: default branch, branch, tag, full SHA, a missing ref, a subfolder, and cleanup.
