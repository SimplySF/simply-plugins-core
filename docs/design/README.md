# Design Documents

Every new feature in this repo gets a design document here **before** it gets code. The point isn't
ceremony — it's that a year from now, the "why" behind a command's shape (why this package, why this
flag, what we rejected) is recoverable without archaeology through git history and PR threads.

## Process

1. **Write the design doc first.** Copy the [template](#template) into
   `docs/design/NNNN-short-slug.md`, using the next free four-digit number.
2. **Get agreement on it** — on the doc, not on the diff. Decisions are cheapest to change here.
3. **Implement**, then update the doc if the implementation taught you something the design got
   wrong. A design doc that quietly diverges from the shipped behavior is worse than none.
4. **Set the status line** to `Implemented` (with the PR link) when it lands.

A design doc is not a substitute for user-facing docs. Command summaries, flag descriptions, and
examples still live in each package's `messages/*.md` and README — see the root `CONTRIBUTING.md`
checklist. The design doc records the reasoning; `messages/` records the behavior.

## When a design doc is required

- Any new command, or a new subtopic.
- Any change to an existing command's flags, output shape, or error behavior that users would
  notice.
- Any new shared module in `simply-core` or `simply-report`, or a change to how packages depend on
  each other — including how the sibling [`simply-plugins`](https://github.com/SimplySF/simply-plugins)
  repo's plugins consume a library published from here.
- Extracting or growing a library package meant for consumption outside this monorepo (like
  `simply-aep-core`) — a different, higher bar than the monorepo-internal libraries above, since an
  external consumer can't be found and fixed the way an internal one can.

Not required for: bug fixes that restore documented behavior, dependency bumps, test-only changes,
refactors that keep the public surface identical (though a short doc is welcome for large ones —
`packages/simply-cicd/REFACTOR-PLAN.md` is that kind of document).

## Index

> **Repo rename (2026-09-11):** this repository was renamed from `simply-node` to
> `simply-plugins-core`. Links everywhere were repointed, but the prose in these design docs
> deliberately keeps the old name, because that is what the repo was called when each doc was
> written. Read every `simply-node` mention below, and in the docs themselves, as this repo.

Docs 0001-0005, 0007, 0008, and 0021 were removed here when their packages moved to
[`simply-plugins`](https://github.com/SimplySF/simply-plugins) (see 0026) — they're plugin-only,
with no `simply-core`/`-core` library involvement, so they now live only in that repo's
`docs/design/`. Everything below either concerns a library that stayed here, or is one of the four
`-core`-extraction stories duplicated into both repos.

| #                                                                    | Title                                                                                 | Status                                                                |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [0006](0006-api-request-budget.md)                                   | API request budget check                                                              | Implemented                                                           |
| [0009](0009-aep-library-consumption.md)                              | Splitting `simply-aep-core` out of `simply-aep`                                       | Implemented                                                           |
| [0010](0010-at4dx-domain-process-binding-validate.md)                | `simply aep at4dx domain-process-binding validate`                                    | Implemented                                                           |
| [0011](0011-domain-process-binding-issue-scoping.md)                 | Scoped domain-process-binding validation                                              | Implemented                                                           |
| [0012](0012-at4dx-domain-process-binding-create-set.md)              | `simply aep at4dx domain-process-binding create`/`set`                                | Implemented                                                           |
| [0013](0013-flow-and-permission-set-assignment-cleanup.md)           | `simply flow delete`/`version prune`, `simply permissions assignment delete`          | Implemented                                                           |
| [0014](0014-domain-process-binding-entity-definition-eligibility.md) | `domain-process-binding validate`: EntityDefinition field-choice checks               | Implemented                                                           |
| [0015](0015-at4dx-binding-validate-create-set.md)                    | `simply aep at4dx binding validate`/`create`/`update`                                 | Implemented                                                           |
| [0016](0016-at4dx-selector-config-field-set-inclusion.md)            | `simply aep at4dx field-set-inclusion list`/`validate`/`create`/`update`              | Implemented                                                           |
| [0017](0017-at4dx-binding-unit-of-work-write-support.md)             | `binding validate`/`create`/`update` for UnitOfWork bindings                          | Implemented                                                           |
| [0018](0018-domain-process-binding-set-rename-to-update.md)          | Rename `domain-process-binding set` to `update`                                       | Implemented                                                           |
| [0019](0019-plugin-core-library-extraction.md)                       | Extracting `-core` library packages from the other `simply-*` plugins                 | Implemented                                                           |
| [0020](0020-simply-document-core.md)                                 | Splitting `simply-document-core` out of `simply-document`                             | Implemented                                                           |
| [0022](0022-at4dx-update-xml-shape-preservation.md)                  | AT4DX `update` commands preserve existing `.md-meta.xml` shape                        | Implemented                                                           |
| [0023](0023-simply-apex-core.md)                                     | Splitting `simply-apex-core` out of `simply-apex`                                     | Implemented                                                           |
| [0024](0024-apex-test-suite-generate.md)                             | `simply apex test-suite generate`                                                     | Implemented                                                           |
| [0025](0025-at4dx-platform-event-subscription-support.md)            | AT4DX Platform Event Subscription support                                             | Planned                                                               |
| [0026](0026-split-simply-node-simply-plugins-repos.md)               | Splitting `simply-node` into `simply-node` + `simply-plugins` repos                   | Implemented                                                           |
| [0027](0027-core-extraction-round-1-post-split.md)                   | Continuing `-core` extraction under the two-repo split (round 1, excl. `simply-cicd`) | Implemented                                                           |
| [0028](0028-simply-permissions-core.md)                              | Splitting `simply-permissions-core` out of `simply-permissions`                       | Implemented                                                           |
| [0029](0029-simply-sobject-core.md)                                  | Splitting `simply-sobject-core` out of `simply-sobject`                               | Implemented                                                           |
| [0030](0030-simply-community-core.md)                                | Splitting `simply-community-core` out of `simply-community`                           | Implemented                                                           |
| [0031](0031-simply-data-core.md)                                     | Splitting `simply-data-core` out of `simply-data`                                     | Implemented                                                           |
| [0032](0032-simply-package-core.md)                                  | Splitting `simply-package-core` out of `simply-package`                               | Implemented                                                           |
| [0033](0033-simply-schema-core.md)                                   | Splitting `simply-schema-core` out of `simply-schema`                                 | Implemented                                                           |
| [0034](0034-content-note-upload.md)                                  | Content Note bulk upload (`simply-core` + `simply-data-core`)                         | Implemented                                                           |
| [0035](0035-simply-project-setup-core.md)                            | `@simplysf/simply-project-setup-core`                                                 | Implemented                                                           |
| [0036](0036-at4dx-domain-binding-trigger-validate.md)                | `simply-aep-core`: `missing-domain-trigger` binding validation rule                   | Implemented                                                           |
| [0037](0037-simply-cicd-core.md)                                     | Splitting `simply-cicd-core` out of `simply-cicd`                                     | Implemented                                                           |
| [0038](0038-simply-project-setup-core-file-write-strategies.md)      | `simply-project-setup-core`: `jsonMergeFiles`/`regexCustomizations` file strategies   | Planned                                                               |
| [0039](0039-package-dependencies-install-service.md)                 | `simply-package-core`: `installPackageDependencies` service (used by `simply-cicd`)   | Implemented                                                           |
| [0040](0040-community-publish-request-timeouts.md)                   | Bounded per-attempt timeouts for community publish network calls                      | Implemented                                                           |
| [0041](0041-permissions-build-from-file.md)                          | `simply-permissions-core`: build service for `permissions build --file`               | Planned                                                               |
| [0042](0042-settings-address-states.md)                              | `simply-settings-core`: create/activate State and Country/Territory picklist states   | Implemented                                                           |
| [0043](0043-settings-address-states-iso-codes.md)                    | `simply-settings-core`: fetch state definitions from an ISO 3166-2 source at run time | Planned                                                               |
| [0044](0044-community-publish-cancel-stalled-requests.md)            | Send the community publish POST, and cancel (not abandon) stalled requests            | In progress                                                           |
| [0045](0045-aep-core-generation-engine.md)                           | `simply-aep-core`: the AEP generation engine, ported from `apx-core`                  | Implemented                                                           |
| [0046](0046-simply-flow-core.md)                                     | Splitting `simply-flow-core` out of `simply-flow`                                     | In progress                                                           |
| [0047](0047-permissions-build-check.md)                              | `simply permissions build --check`                                                    | Implemented                                                           |
| [0048](0048-permissions-build-discover.md)                           | `simply permissions build` with no flags builds every `.psbuild.json` file            | Implemented                                                           |
| [0049](0049-psbuild-single-permission-set.md)                        | One permission set per `.psbuild.json` file; `--file` removed                         | Implemented                                                           |
| [0050](0050-permissions-config-record-access-names.md)               | Overrides use `viewAllRecords` / `modifyAllRecords`                                   | Implemented                                                           |
| [0051](0051-permissions-config-metadata-names.md)                    | Override sections and keys match the PermissionSet metadata                           | Implemented                                                           |
| [0052](0052-package-dependencies-clone.md)                           | `simply package dependencies clone`                                                   | In progress                                                           |
| [0053](0053-simply-cicd-core-common.md)                              | Moving the rest of `simply-cicd`'s `common/` into `simply-cicd-core`                  | Implemented                                                           |
| [0054](0054-cicd-core-sf-libraries.md)                               | `simply-cicd-core`: replace `sf` CLI shell-outs with library calls                    | Implemented                                                           |
| [0055](0055-scratch-org-active-limit-check.md)                       | `create-scratch` checks the Dev Hub's active scratch org limit too                    | Implemented                                                           |
| [0056](0056-document-erd.md)                                         | `simply document erd`: Mermaid ERDs of a project's data model                         | Accepted — core implemented (simply-document-core 0.3.0); CLI pending |
| [0057](0057-project-release-roll-forward.md)                         | `simply project release roll-forward` and `simply-project-core`                       | In progress                                                           |
| [0058](0058-cicd-install-dependencies-retry.md)                      | `simply-cicd-core`: `installDependencies` retry support                               | Planned                                                               |
| [0059](0059-sfdevrc-shared-config.md)                                | Shared, platform-agnostic `.sfdevrc.json` in `simply-core`                            | Accepted                                                              |
| [0060](0060-cicd-env-var-simply-prefix.md)                           | `SIMPLY_CICD_` prefix for every variable `simply-cicd-core` defines                   | Accepted                                                              |
| [0061](0061-project-release-create.md)                               | `simply project release create`                                                       | In progress                                                           |
| [0062](0062-release-create-increments.md)                            | Configurable version increments for `simply project release create`                   | In progress                                                           |
| [0063](0063-happy-soup-release-branches.md)                          | `simply cicd happy-soup release create` and `release stage`                           | In progress                                                           |
| [0064](0064-release-commit-hooks.md)                                 | Release commits that survive reformatting pre-commit hooks                            | Implemented                                                           |
| [0065](0065-happy-soup-merge-release.md)                             | `simply cicd deploy happy-soup merge-release`                                         | In progress                                                           |
| [0066](0066-gitlab-provider-on-simply-gitlab-core.md)                | The GitLab VCS provider on `@simplysf/simply-gitlab-core`                             | Implemented                                                           |
| [0067](0067-simply-project-init-core.md)                             | `@simplysf/simply-project-init-core`: creating a new project from a template          | Implemented                                                           |
| [0068](0068-alm-host-issue-links.md)                                 | ALM issue links built from the provider and host                                      | Implemented                                                           |
| [0069](0069-installed-package-component-remove.md)                   | Removing components from an installed unlocked package                                | Planned                                                               |
| [0070](0070-notify-canceled-cards.md)                                | Canceled cards for the notify commands                                                | In progress                                                           |
| [0071](0071-permissions-build-explain.md)                            | `simply permissions build --explain`; warn on untracked deciding metadata             | In progress                                                           |
| [0072](0072-happy-soup-branch-sync.md)                               | Syncing environment branches after a merge into production                            | In progress                                                           |
| [0073](0073-report-to-soql.md)                                       | `simply analytics report soql`: convert a report into SOQL                            | Implemented (core); plugin pending                                    |
| [0074](0074-data-export-import.md)                                   | `simply data export`/`import`: choose the API and batch size                          | Implemented (core); plugin pending                                    |
| [0075](0075-release-create-delete-source.md)                         | Deleting the source branch after `release create` promotes the new one                | Implemented (core); plugin pending                                    |
| [0076](0076-erd-cycle-free-layout.md)                                | `simply document erd`: cycle-closing relationships as fields, merged lines            | Implemented                                                           |
| [0077](0077-deploy-rules-sfdx-dependencies.md)                       | Deploy rules: fail on a dependency missing from the deploy config                     | Draft                                                                 |
| [0078](0078-deploy-rules-changed-dependencies.md)                    | Deploy rules: only require a dependency the merge request changes                     | Draft                                                                 |
| [0079](0079-core-boundary-cleanup.md)                                | Core boundary cleanup: CI/CD barrel, `simply-core` entry, one git runner              | Accepted                                                              |
| [0080](0080-cicd-core-subpath-exports.md)                            | Subpath exports for `simply-cicd-core`                                                | Implemented                                                           |
| [0082](0082-shared-git-runner.md)                                    | One git runner for project init, CI, and release                                      | Implemented                                                           |
| [0083](0083-external-error-attribution.md)                           | Say when a reported error isn't from Simply CI/CD                                     | Implemented (core); plugin pending                                    |
| [0084](0084-turborepo-task-running.md)                               | Turborepo for build, lint, and test tasks                                             | Implemented                                                           |
| [0085](0085-typed-records.md)                                        | Typed records across REST and Bulk: `queryTyped` and `importRecords`                  | Implemented                                                           |
| [0086](0086-pre-install-and-post-install.md)                         | A `pre-install` deploy stage, and post-install scripts between package installs       | Implemented                                                           |
| [0087](0087-erd-org-source.md)                                       | ERD wording for objects read from an org                                              | Implemented (core); plugin pending                                    |
| [0088](0088-package-dependencies-sync.md)                            | `syncPackageDependencies`: match another project's package dependencies               | Implemented (core); plugin pending                                    |

## Template

```markdown
# NNNN — Title

**Status:** Draft | Planned | Implemented (PR #N) | Superseded by NNNN
**Package:** the `packages/*` this lands in
**Date:** YYYY-MM-DD

## Problem

What the user can't do today, and why that hurts.

## Decision

The one-paragraph answer: what we're building and where it lives.

## Behavior

The user-visible contract — command name, flags, resolution rules, output, errors. Tables beat
prose for lookup rules.

## Alternatives considered

Each option we rejected and the specific reason. This section is the one future readers come back
for.

## Implementation plan

Files added/changed, in the order they'd be written.

## Testing

Unit and NUT coverage, and what each case pins down.

## Open questions

Anything deliberately left undecided, and who decides it.
```
