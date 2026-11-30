---
title: simply-project-init-core
description: Usage examples for @simplysf/simply-project-init-core.
---

The backend engine behind a "create a new project from our template" command: create the GitLab
project from a template, clone it, apply the template's customization, record it in
`.sfdevrc.json`, push, hold it to a configuration baseline, and register its unlocked package. Full
signatures and types are in the [API reference](/api/simply-project-init-core/readme/).

This package ships **no template conventions**. Which placeholders a template has, what the new
project is called, and how progress is shown are supplied by the command that calls it. Nothing
here prompts, prints, or reads the environment.

## Creating a project end to end

```ts
import { resolveGitLabConfig } from '@simplysf/simply-gitlab-core';
import { initProject } from '@simplysf/simply-project-init-core';

const result = await initProject({
  gitlab: resolveGitLabConfig(),
  project: {
    name: 'MYPF Billing App',
    path: 'billing-app',
    namespace: 'platform/salesforce/apps',
    templateProject: 'platform/templates/sfdx-package',
  },
  targetDir: './billing-app',
  customization: {
    renames: [{ from: 'sfdx-source/ref2gp', to: 'sfdx-source/mypf' }],
    replacements: [{ path: 'sfdx-project.json', search: 'ref2gp', replace: 'mypf' }],
  },
  commitMessage: 'chore: set up billing-app from the template',
  package: { devHub: devHubOrg.getConnection(), name: 'billing-app', path: 'sfdx-source/mypf' },
  onProgress: ({ step, status }) => console.log(`${step}: ${status}`),
});
```

The steps run in this order, and `onProgress` reports each as `started`, `done`, or `skipped`:
`membership`, `create`, `clone`, `customize`, `sfdevrc`, `push`, `baseline`, `dependencies`,
`package`, `push-package`.

## When something fails

Before the GitLab project exists (a membership check, a non-empty target directory, a refused
create), `initProject` throws an ordinary `Error`, and nothing was created.

After it exists, it throws an `InitProjectError` with the `step` it stopped at and a `partial`
result. Nothing is deleted automatically, because deleting a GitLab project cannot be undone, so the
error's message names the project for the user to finish or remove.

A baseline that stops part-way is not an error: it is returned in `result.baseline` with the
section that failed, because the project is usable and `simply gitlab config plan` shows what is
left.

## Customizing a template on its own

For a project that already exists locally, the customization step works alone:

```ts
import { customizeTemplate, writeSfDevRcVcs } from '@simplysf/simply-project-init-core';

const result = await customizeTemplate('./billing-app', {
  renames: [{ from: 'sfdx-source/ref2gp', to: 'sfdx-source/mypf' }],
  replacements: [{ path: 'sfdx-project.json', search: 'ref2gp', replace: 'mypf' }],
});
for (const skipped of result.skipped) console.warn(`${skipped.kind} ${skipped.path}: ${skipped.reason}`);

await writeSfDevRcVcs('./billing-app', { provider: 'gitlab', projectId: '1234' });
```

Renames run first, so replacements and transforms name the renamed paths. Replacements are literal,
never regular expressions. A rule whose file is missing is reported in `skipped` rather than failing,
so a template that has drifted from its rules shows up.

## Credentials

git authenticates with the same GitLab token as the API, sent through `GIT_CONFIG_*` environment
variables. It never appears in a command-line argument (which other users on the machine can see),
in the clone's remote URL or `.git/config`, or in an error message. A CI job token
(`tokenKind: 'job'` on the `GitLabConfig`) authenticates as `gitlab-ci-token`.
