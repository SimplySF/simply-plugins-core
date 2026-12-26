---
title: simply-project-init-core
description: The primary functions of @simplysf/simply-project-init-core, with worked examples.
---

The backend engine behind a "create a new project from our template" command: create the project
from a template on a hosting platform, clone it, apply the template's customization, record it in
`.sfdevrc.json`, push, apply the platform's post-create configuration, and register its unlocked
package. Full signatures and types are in the [API reference](/api/simply-project-init-core/readme/).

This package ships **no template conventions**. Which placeholders a template has, what the new
project is called, and how progress is shown are supplied by the command that calls it. Nothing
here prompts, prints, or reads the environment.

```sh
npm install @simplysf/simply-project-init-core
```

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                                            | Use                                                       |
| ----------------------------------------------------------------------- | --------------------------------------------------------- |
| Create a project from a template, from repository to registered package | [`initProject`](#creating-a-project-end-to-end)           |
| Host the new project on GitLab                                          | [`gitlabProjectHost`](#creating-a-project-end-to-end)     |
| Fill in a template's placeholders in a local folder                     | [`customizeTemplate`](#customizing-a-template-on-its-own) |

## Creating a project end to end

The hosting platform is a `ProjectHost`. GitLab ships as `gitlabProjectHost`, and everything
GitLab-specific goes into it: the instance and token, the template group, and the configuration
baseline to apply afterwards.

```ts
import { resolveGitLabConfig } from '@simplysf/simply-gitlab-core';
import { gitlabProjectHost, initProject } from '@simplysf/simply-project-init-core';

const result = await initProject({
  host: gitlabProjectHost({ gitlab: resolveGitLabConfig(), baselineConfigPath: './gitlab.json' }),
  project: {
    name: 'MYPF Billing App',
    path: 'billing-app',
    namespace: 'platform/salesforce/apps',
    template: 'platform/templates/sfdx-package',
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
`membership`, `create`, `clone`, `customize`, `sfdevrc`, `push`, `configure`, `dependencies`,
`package`, `push-package`.

## Another hosting platform

`initProject` only talks to the platform through `ProjectHost`, so supporting another one, such as
GitHub, means writing a host, not changing `initProject`:

```ts
import type { ProjectHost } from '@simplysf/simply-project-init-core';

const githubHost: ProjectHost = {
  kind: 'github', // recorded as vcs.provider in .sfdevrc.json
  host: undefined, // github.com, the provider default
  gitCredential: { username: 'x-access-token', token },
  async createFromTemplate(request) {
    // POST /repos/{template}/generate with { owner: request.namespace, name: request.path, ... }
    return { key: `${owner}/${request.path}`, pathWithNamespace: `${owner}/${request.path}`, webUrl, cloneUrl };
  },
  // assertMembership and configure are optional.
};
```

A host without `assertMembership` can't be given a `membershipGroup`: `initProject` refuses before
creating anything, rather than skip a check the caller asked for. A host without `configure` skips
that step.

## When something fails

Before the project exists (a membership check, a non-empty target directory, a refused create),
`initProject` throws an ordinary `Error`, and nothing was created.

After it exists, it throws an `InitProjectError` with the `step` it stopped at and a `partial`
result. Nothing is deleted automatically, because deleting a hosted project cannot be undone, so
the error's message names the project for the user to finish or remove.

Post-create configuration that stops part-way is not an error: it is returned in
`result.configuration` with the section that failed, because the project is usable. For GitLab's
baseline, `simply gitlab config plan` shows what is left.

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

git authenticates with the host's `gitCredential`, sent as Basic auth through `GIT_CONFIG_*`
environment variables. The token never appears in a command-line argument (which other users on the
machine can see), in the clone's remote URL or `.git/config`, or in an error message.
`gitlabProjectHost` uses `oauth2`, or `gitlab-ci-token` for a CI job token (`tokenKind: 'job'` on
the `GitLabConfig`).
