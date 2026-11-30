# Contributing to @simplysf/simply-project-init-core

Engine for standardizing a Salesforce DX project's files, `.gitignore`, and `package.json` dependencies/scripts from a consumer-supplied set of template packs, presets, and defaults. This package is part of the [`simply-plugins-core`](https://github.com/SimplySF/simply-plugins-core) monorepo.

**Start with the [root CONTRIBUTING.md](https://github.com/SimplySF/simply-plugins-core/blob/main/CONTRIBUTING.md).** It covers repository structure, environment setup, commit conventions, versioning and publishing, CI, git hooks, and the pull request process — all of which apply here. This file covers only what is specific to this package.

## Working on this package

Run from this directory to target just this package:

```sh
pnpm run build       # compile + lint
pnpm test            # the full gate CI runs
pnpm run test:only   # just the unit tests, skipping lint and the doc gates
pnpm run lint
```

## This is a library, not a CLI plugin

There are no commands, no `command-snapshot.json`, and no `messages/` help text here, and no
template conventions either. Which placeholders a template has, what the new project is called, and
how progress is shown are all supplied by the consumer command that calls into this package; see
[docs/design/0067-simply-project-init-core.md](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0067-simply-project-init-core.md)
for why.

Two rules hold this package together:

- **Nothing here prompts, prints, or reads the environment.** Progress goes out through
  `onProgress`; configuration comes in through options.
- **A token never reaches a command line or a file.** git gets it through `GIT_CONFIG_*`
  environment variables (see `src/git.ts`); a test asserts it is absent from every argument.
