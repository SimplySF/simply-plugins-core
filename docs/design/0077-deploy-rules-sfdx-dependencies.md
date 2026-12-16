# 0077 — Deploy rules: fail on a dependency missing from the deploy config

**Status:** Draft
**Package:** `simply-cicd-core` (consumed by `simply-cicd` in `simply-plugins`)
**Date:** 2026-12-15
**Amended by:** [0078](0078-deploy-rules-changed-dependencies.md) (only a dependency the merge request changes fails)

## Problem

A deploy rules file (`config/deploy-rules.json`) says which stages a deployment must run, e.g.
"`core` must run `postDeploy`". `validateDeploymentRules` checks a rule only when the deploy config
(`config/deploy.json`, or a happy-soup release config) contains a deployment the rule names. When
the deployment isn't there, the rule is skipped without a word.

That misses the case the rule exists for. A package the project depends on in `sfdx-project.json`
but that nobody added to the deploy config never runs its required stages, and the deploy passes.
Forgetting to add the entry is the likelier mistake than adding it with the wrong stages.

## Decision

The rules check also reads `sfdx-project.json` from the working directory. A rule whose
`deploymentName` matches a package dependency there, and that matches no deployment in the deploy
config, is a failure, reported with the other rule failures. Rules for deployments that are present
are checked as before. A missing deploy config is checked as an empty one, and the `validate`
commands now run the same check a deploy does, so a merge request pipeline catches the missing
entry before anything deploys.

## Behavior

A rule's `deploymentName` matches a dependency in `sfdx-project.json` when any package directory's
`dependencies` has an entry whose `package` is:

| `package` value         | Matches `deploymentName: "core"` | Why                                                                 |
| ----------------------- | -------------------------------- | ------------------------------------------------------------------- |
| `core`                  | yes                              | the `{ package, versionNumber }` form                               |
| `core@2.20.2-4`         | yes                              | a version alias; the same `name@` prefix `cloneRepo` uses for a ref |
| `core@2.20.2-4-feature` | yes                              | a 2GP branch version alias                                          |
| `core-extensions`       | no                               | only the exact name or the `name@` prefix counts                    |

| Deploy config has the deployment | Dependency in `sfdx-project.json` | Result                                                    |
| -------------------------------- | --------------------------------- | --------------------------------------------------------- |
| yes                              | either                            | required stages checked, as today                         |
| no                               | yes                               | **failure** (new)                                         |
| no                               | no                                | skipped, as today: the rule doesn't apply to this project |

The new failure reads, alongside any missing-stage failures:

```
Deployment with name 'core' is a dependency in sfdx-project.json and is required by the deployment
rules to run 'postDeploy', but it is missing from config/deploy.json.
```

- A rule with only `deploymentSlug` can't be matched to `sfdx-project.json`, which knows packages,
  not repositories. It behaves as today.
- No `sfdx-project.json` in the working directory (e.g. a happy-soup repository without one): the
  new check is skipped, with a debug line. An unreadable or invalid one is an error, as a bad rules
  file is.
- No deploy config file at all: checked as an empty config. A rule for a dependency fails; with no
  such rule the stage is skipped with its existing warning, as before.

`simply cicd deploy project validate` and `happy-soup validate` (`validateDeployFiles`) still check
each file's schema first, then, when both a config path and a rules file are given, run the same
check: a missing required stage fails there too, not only a missing dependency. With no config path
(no `--deploy-config-file` and nothing derivable from `--source-branch-name`) there is nothing to
check against, and only the schemas are validated, as before.

## Alternatives considered

**Failing for every `sfdx-project.json` dependency missing from the deploy config, rules or not.**
Many dependencies (managed packages, `fflib`) are installed, not deployed from source, and have no
deployment. The rules file is where a team says a package must be deployed, so it stays the trigger.

**A new rule property, e.g. `"required": true`.** It would make the behavior opt-in, but a rule that
names a dependency and silently passes when the dependency isn't deployed is the bug. Requiring
every team to add a flag to get the behavior the rule already implies isn't worth the extra key.

**Matching through `packageAliases` to package IDs.** `cloneRepo` already ties a deployment to a
dependency by the `name@` prefix; using the same rule keeps one definition of "this deployment is
that package".

**Skipping the check when the deploy config file is missing.** The missing file already warns, and
a stage can legitimately have no config. But a project that depends on a package its rules require
has to deploy it, and a missing file is the same omission as a missing entry, so it fails too.

## Implementation plan

1. `src/deploy/deployCommon.ts`: `validateDeploymentRules` takes an optional third argument,
   `{ project, deployConfigFile }`: the parsed `SfdxProject` and the config's path for the message.
   Existing callers are unaffected. A private `isSfdxDependency` applies the matching table above
   across every package directory.
2. `loadAndValidateDeployConfig(deployConfigFile, deployRulesFile)`, exported: loads the config
   (`undefined` when missing), reads `sfdx-project.json` (`undefined` when missing), and runs the
   check with a missing config as an empty one. `runDeploymentSteps` and `validateDeployFiles` both
   use it, so the two can't disagree.
3. Package README: the new export.
4. `simply-plugins`: the `deploy`/`validate` command messages that describe `--deploy-rules-file`
   mention the new failure, with the dependency bump.

## Testing

`deployCommon.test.ts`, through `validateDeploymentRules`:

- A rule for a dependency missing from the deploy config fails, for each matching `package` form.
- The failure is reported together with a missing-stage failure for another rule.
- A dependency in a non-default package directory still counts.
- Skipped: a name that isn't a dependency, a near-miss name (`core-extensions`), a slug-only rule,
  and no `sfdx-project.json`.
- A dependency the config does contain is checked for its stages, as before.

Through `runDeploymentSteps`: a missing config with a rule for a dependency fails before any script
runs.

`validate.test.ts`, through `validateDeployFiles`: a missing dependency fails, both with a config
that lacks it and with no config file; a missing required stage now fails there too; a config with
the dependency and its stages passes.

## Open questions

None. Both questions in the draft (whether the `validate` commands run the check, and what a missing
deploy config does) were decided with the user on 2026-12-15, as described above.
