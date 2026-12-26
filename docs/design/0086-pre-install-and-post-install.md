# 0086 — A `pre-install` deploy stage, and post-install scripts between package installs

**Status:** Implemented (core); plugin pending
**Package:** `packages/simply-package-core` (install hooks), `packages/simply-cicd-core` (stage and
scripts); consumed by `simply-cicd` in `simply-plugins`, whose design doc 0081 covers the commands
**Date:** 2026-12-26

## Problem

Two kinds of work have no place in a deployment pipeline:

- **Before packages install.** Some metadata has to be deployed first, or released from the package
  that owns it so that another package can take it over (`simply package component remove`).
  `pre-destructive` is the only stage before `install-packaged`, and it is for deletions.
- **Right after one package installs.** Second-generation unlocked packages can't have a post-install
  script. Steps such as reconfiguring a named credential have to run straight after their package
  installs and before the next one starts. `post-deploy` runs only after every package.

## Decision

Add a `pre-install` stage that works like `pre-destructive`, and let `install-packaged` run a package's
own `bin/postInstall.sh` right after that package is installed or upgraded. Both work for
`deployProject` and `deployHappySoup`. The install engine gains hooks, so that `simply-cicd-core` can run
the scripts without `simply-package-core` knowing about them.

## Behavior

### `pre-install`

Runs `bin/preInstall.sh` for each deployment that sets `preInstall`, and for a project's own repository.
The deployment rules and `DEPLOY_PROGRESS.json` use the same key. Resuming and `startFrom` work as they
do for `pre-destructive`.

### Post-install scripts

A deployment opts in with `"postInstall": true`. It is matched to an `sfdx-project.json` dependency by
the `name` or `name@` prefix that `cloneRepo` and the deployment rules use. The script comes from that
package's repository, at the version being installed, and gets the same arguments as every other stage
script.

| What happened to the package                                | Script                                 |
| ----------------------------------------------------------- | -------------------------------------- |
| Fresh install, or upgraded from another version             | Runs                                   |
| Already installed (skipped, or reinstalled by `All`)        | Doesn't run                            |
| Already installed, and its script is recorded as unfinished | Runs                                   |
| Already installed, and `rerunPostInstall` names it          | Runs                                   |
| Install failed or is still in progress                      | Doesn't run; the stage stops as before |

- **A failing script fails the stage**, so the next package isn't installed. The hooks are outside the
  install retry, so the package isn't installed again.
- **Repositories are cloned before the first install**, and only for scripts that will run. A wrong
  `slug` or `ref`, or a missing CI job token, fails before the org changes.
- **A `postInstall` deployment that isn't a dependency fails** in every stage and in `validate`, since
  its script would never run. This check is skipped without an `sfdx-project.json`.
- **A repository without the script** logs a warning, and the install continues.

A project's own package needs no config entry, as with its other local scripts. That install doesn't
go through the dependency analysis and always reinstalls, so when a `bin/postInstall.sh` exists, the
installed version is looked up first to apply the same table. If the install outlasts its 120-minute
wait, the stage then fails instead of warning and continuing, because the script needs a finished
install.

`install-packaged` now reads the deployment config, so an invalid config or a broken rule fails that
stage too. Happy soup can run without one: it warns and installs as before.

### Retries

After a script fails, the analysis reports its package as `Skipped`, exactly like one that needs
nothing. The stage therefore keeps its own record, `POST_INSTALL_PROGRESS.json`:

```json
{ "unfinished": { "core": "04t..." } }
```

Every planned script is recorded before the first install, which also covers a job stopped between an
install and its script. An entry is removed when its script succeeds. On a retry, a package that is
already installed runs its script if the recorded version is the one in the org, and an entry for any
other version is dropped.

The file has to survive the failed job, which in GitLab means a cache with `when: always`. That rules
out `DEPLOY_PROGRESS.json`: earlier stages pass it on as an artifact, and GitLab restores caches before
artifacts, so the artifact would overwrite the cached copy. For the same reason the file is written
even when nothing is unfinished: a cache keeps its previous copy when the file is missing.

`rerunPostInstall` is the way out when the record is lost. A name without a post-install script is an
error, and blank names are ignored so that a pipeline can pass an unset variable.

### `installPackageDependencies` hooks

| Hook                       | Called                                                                   |
| -------------------------- | ------------------------------------------------------------------------ |
| `beforeInstalls(packages)` | Once, after every package is compared with the org, before any installs  |
| `afterPackage(package)`    | After each package, `Installed` or `Skipped`, before the next one starts |

A hook's error is thrown unchanged. `simply-cicd-core` keeps it apart from install errors, so that a
failed script isn't reported as coming from Salesforce package installation (0083).

## Alternatives considered

- **A CI job per package.** Job lists would have to be generated from `sfdx-project.json`, and each
  install would pay for a new job and login.
- **Scripts in the deploying repository.** No clone, but every repository that installs the package
  would copy the script and have to keep it in step with the version.
- **Running scripts on every deployment.** Retries would need no record, but scripts would run when
  nothing about the package changed. Rejected by the maintainer.
- **Rerunning a failed script only by hand.** No cache, but a plain retry would skip the script and
  pass, leaving the org misconfigured. Rejected by the maintainer.
- **A single `afterPackage` hook that clones when needed.** A wrong `ref` for the third package would
  only surface with two already installed.

## Limits

- Scratch org builds (`installDependencies`) don't run post-install scripts. No package install depends
  on an earlier one's script, so the builds work without them.
- `upgradedPackages` in `DEPLOY_PROGRESS.json` is written after the installs finish. When a script fails,
  the packages upgraded in that attempt are missing from the release notification, as they already are
  when a later install fails.
- `simply-cicd` versions before this one reject the new config keys, so upgrade the plugin before adding
  them.

## Testing

- `packageDependenciesInstall.test.ts`: hook order, a failing hook stops the run without a reinstall, and
  no hook runs after a failed install.
- `postInstall.test.ts`: each row of the table, cloning and recording before the first install, a retry
  after a failure, stale and unreadable records, reruns by name, and a project's own package.
- `deployProject.test.ts` and `deployHappySoup.test.ts`: the order around a project's own install, an
  install still in progress, a failing script after a git tag install, and a missing config.
