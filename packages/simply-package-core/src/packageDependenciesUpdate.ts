/*
 * Copyright (c) 2026, SimplySF.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { Connection, SfProject } from '@salesforce/core';
import { isSubscriberPackageVersionId } from './packageUtils.js';
import {
  buildVersionService,
  type PackageVersionService,
  type VersionChoice,
  type VersionServiceFilterIds,
} from './packageVersionService.js';
import type { DependencyChange, PackageDependenciesManageResult } from './schemas/manage/dependencyChange.js';
import type { ParsedDependency } from './schemas/manage/parsedDependency.js';
import { buildProjectService } from './sfdxProjectService.js';

/**
 * How each dependency's new version is chosen.
 *
 * - `released`: the latest released version on the main branch or a release branch.
 * - `latest`: a non-pinned `LATEST` build of the dependency's current major.minor.patch.
 * - `interactive`: the caller's `selectVersion` picks from the full ranked list.
 */
export type DependencyUpdateMode = 'released' | 'latest' | 'interactive';

/** What `selectVersion` is asked to choose between, in `interactive` mode. */
export type DependencyVersionRequest = {
  packageDirectory: string;
  /** The dependency as currently specified, e.g. `MyPkg@1.2.0-3 (04t…)`. */
  dependencyDisplayName: string;
  /** The package's own name, e.g. `MyPkg`, for a prompt such as "Select a version of MyPkg". */
  packageDisplayName: string;
  /** In display order, never empty. */
  choices: VersionChoice[];
};

/**
 * What happened to one dependency, reported as it happens so a command can print as it goes.
 *
 * - `not-managed`: the Dev Hub doesn't own this package, so it was left alone.
 * - `reviewing`: about to choose a version; always followed by one of the three below.
 * - `no-alternatives`: there was nothing to choose from, so it was left alone.
 * - `ignored`: listed in the project's ignore list, so its current version was kept.
 * - `selected`: a version was chosen; `changed` says whether it differs from the current one.
 */
export type DependencyUpdateEvent =
  | { kind: 'not-managed'; packageDirectory: string; dependencyDisplayName: string }
  | { kind: 'reviewing'; packageDirectory: string; dependencyDisplayName: string }
  | { kind: 'no-alternatives'; packageDirectory: string; dependencyDisplayName: string }
  | { kind: 'ignored'; packageDirectory: string; dependencyDisplayName: string }
  | {
      kind: 'selected';
      packageDirectory: string;
      dependencyDisplayName: string;
      newAlias: string;
      changed: boolean;
    };

/** The two slow phases, for a spinner. */
export type DependencyUpdateStage = 'analyzing-project' | 'loading-dev-hub';

export type UpdatePackageDependenciesOptions = {
  /** A Dev Hub connection. */
  connection: Connection;
  project: SfProject;
  mode: DependencyUpdateMode;
  /** The feature branch to offer versions from, in `interactive` mode. */
  branch?: string;
  /** Required in `interactive` mode: returns the `value` of one of the request's choices. */
  selectVersion?: (request: DependencyVersionRequest) => Promise<string>;
  onStage?: (stage: DependencyUpdateStage, status: 'started' | 'done') => void;
  onDependency?: (event: DependencyUpdateEvent) => void;
};

/**
 * Updates the package dependencies in `sfdx-project.json` against what the Dev Hub has, choosing
 * each new version by `mode`, and writes the result. A dependency the Dev Hub doesn't own, one with
 * nothing to choose from, and one in the project's ignore list are all left as they are.
 *
 * This is the engine behind `sf simply package dependencies manage`; the command supplies the
 * messages, the spinner, and the interactive prompt.
 *
 * @returns A per-package-directory summary of every dependency and whether it changed.
 */
export async function updatePackageDependencies(
  options: UpdatePackageDependenciesOptions,
): Promise<PackageDependenciesManageResult[]> {
  const { connection, project, mode, onStage } = options;
  if (mode === 'interactive' && options.selectVersion === undefined) {
    throw new Error('updatePackageDependencies: interactive mode needs a selectVersion callback.');
  }

  onStage?.('analyzing-project', 'started');
  const projectService = await buildProjectService(project);
  const dependenciesByDirectory = projectService.getDependenciesByDirectory();
  const dependenciesToIgnore = projectService.getDependenciesToIgnore();
  const branchesWithReleased = projectService.getBranchesWithReleasedVersions();
  onStage?.('analyzing-project', 'done');

  const allDependencies = [...dependenciesByDirectory.values()].flat();
  const filterIds: VersionServiceFilterIds = {
    package2Ids: allDependencies.flatMap((d) => (d.package2Id ? [d.package2Id] : [])),
    subscriberVersionIds: allDependencies.flatMap((d) =>
      d.subscriberPackageVersionId ? [d.subscriberPackageVersionId] : [],
    ),
  };

  onStage?.('loading-dev-hub', 'started');
  const versionService = await buildVersionService(connection, project, filterIds);
  onStage?.('loading-dev-hub', 'done');

  const context: ReviewContext = {
    versionService,
    findAlias: projectService.findAlias.bind(projectService),
    dependenciesToIgnore,
    branchesWithReleased,
    options,
  };
  const changesByDirectory = new Map<string, DependencyChange[]>();
  const results: PackageDependenciesManageResult[] = [];

  for (const [packageDirectory, dependencies] of dependenciesByDirectory) {
    const changes: DependencyChange[] = [];
    changesByDirectory.set(packageDirectory, changes);
    const dirResult: PackageDependenciesManageResult = { packageDirectory, changes: [] };

    for (const rawDependency of dependencies) {
      // eslint-disable-next-line no-await-in-loop -- one dependency (and one prompt) at a time, in order
      const reviewed = await reviewDependency(context, packageDirectory, rawDependency);
      if (reviewed.change !== undefined) changes.push(reviewed.change);
      dirResult.changes.push(reviewed.summary);
    }

    results.push(dirResult);
  }

  await projectService.applyChanges(changesByDirectory);
  return results;
}

/** What every dependency's review needs, gathered once. */
type ReviewContext = {
  versionService: PackageVersionService;
  findAlias: (id: string) => string | undefined;
  dependenciesToIgnore: string[];
  branchesWithReleased: string[];
  options: UpdatePackageDependenciesOptions;
};

type ReviewedDependency = {
  /** What to write back, when anything; a dependency with nothing to choose from writes nothing. */
  change?: DependencyChange;
  summary: PackageDependenciesManageResult['changes'][number];
};

/** The id a dependency is aliased by: its pinned version when it has one, else its package. */
const idOf = (dependency: ParsedDependency): string =>
  dependency.subscriberPackageVersionId ?? dependency.package2Id ?? '';

/** Whether the Dev Hub owns this dependency's package, or at least the version it pins. */
const isManagedByDevHub = (
  versionService: PackageVersionService,
  dependency: ParsedDependency,
  package2Id: string,
): boolean =>
  versionService.knowsAboutPackage(package2Id) ||
  versionService.knowsAboutVersion(dependency.subscriberPackageVersionId ?? '');

/** A dependency written back exactly as it was. */
function keepAsIs(dependency: ParsedDependency, alias: string): ReviewedDependency {
  return {
    change: {
      oldAlias: alias,
      oldDependency: dependency,
      newAlias: alias,
      newSubscriberPackageVersionId: dependency.subscriberPackageVersionId,
      newPackage2Id: dependency.package2Id,
      newVersionNumber: dependency.versionNumber,
      isSameAsOld: true,
    },
    summary: { oldAlias: alias, newAlias: alias, changed: false },
  };
}

/** Decides one dependency's new version, reporting each step through `onDependency`. */
async function reviewDependency(
  context: ReviewContext,
  packageDirectory: string,
  rawDependency: ParsedDependency,
): Promise<ReviewedDependency> {
  const { versionService, findAlias, options } = context;
  const report = options.onDependency;
  const dependency = versionService.enrichDependency(rawDependency);
  const package2Id = dependency.package2Id;
  const dependencyDisplayName = buildDisplayName(dependency, findAlias);

  if (!package2Id || !isManagedByDevHub(versionService, dependency, package2Id)) {
    report?.({ kind: 'not-managed', packageDirectory, dependencyDisplayName });
    return keepAsIs(dependency, findAlias(idOf(dependency)) ?? dependencyDisplayName);
  }

  report?.({ kind: 'reviewing', packageDirectory, dependencyDisplayName });

  const oldAlias =
    versionService.getVersionAlias(dependency.subscriberPackageVersionId ?? '') ??
    findAlias(idOf(dependency)) ??
    dependencyDisplayName;

  const isIgnored =
    context.dependenciesToIgnore.includes(package2Id) ||
    context.dependenciesToIgnore.includes(versionService.getPackageAlias(package2Id) ?? '');

  const choices = chooseFrom(versionService, dependency, {
    mode: options.mode,
    isIgnored,
    oldAlias,
    branch: options.branch ?? '',
    branchesWithReleased: context.branchesWithReleased,
  });

  if (choices.length === 0) {
    report?.({ kind: 'no-alternatives', packageDirectory, dependencyDisplayName });
    return { summary: { oldAlias, newAlias: oldAlias, changed: false } };
  }

  const selectedValue =
    options.mode === 'interactive' && !isIgnored
      ? await options.selectVersion!({
          packageDirectory,
          dependencyDisplayName,
          packageDisplayName: versionService.getPackageAlias(package2Id) ?? package2Id,
          choices,
        })
      : choices[0].value;

  const change = buildChange(
    oldAlias,
    dependency,
    selectedValue,
    versionService.getVersionAlias.bind(versionService),
    versionService.getPackage2IdForVersion.bind(versionService),
  );

  report?.(
    isIgnored
      ? { kind: 'ignored', packageDirectory, dependencyDisplayName }
      : {
          kind: 'selected',
          packageDirectory,
          dependencyDisplayName,
          newAlias: change.newAlias,
          changed: !change.isSameAsOld,
        },
  );
  return { change, summary: { oldAlias, newAlias: change.newAlias, changed: !change.isSameAsOld } };
}

/** The choices a dependency's new version is taken from, given the mode and the ignore list. */
function chooseFrom(
  versionService: PackageVersionService,
  dependency: ParsedDependency,
  context: {
    mode: DependencyUpdateMode;
    isIgnored: boolean;
    oldAlias: string;
    branch: string;
    branchesWithReleased: string[];
  },
): VersionChoice[] {
  if (context.isIgnored) {
    // An ignored dependency keeps its current version, when the Dev Hub knows it.
    return dependency.subscriberPackageVersionId &&
      versionService.knowsAboutVersion(dependency.subscriberPackageVersionId)
      ? [{ name: 'Current version specified', value: dependency.subscriberPackageVersionId, short: context.oldAlias }]
      : [];
  }
  switch (context.mode) {
    case 'interactive':
      return versionService.buildInteractiveChoices(dependency, context.branch, context.branchesWithReleased);
    case 'released':
      return versionService.buildReleasedChoices(dependency, context.branchesWithReleased);
    case 'latest':
      return versionService.buildLatestChoices(dependency);
  }
}

/**
 * @param dependency - The dependency to build a display name for.
 * @param findAlias - Looks up a known alias for an ID, if any.
 * @returns A human-readable label for the dependency, preferring its alias when known.
 */
function buildDisplayName(dependency: ParsedDependency, findAlias: (id: string) => string | undefined): string {
  if (dependency.subscriberPackageVersionId) {
    const alias = findAlias(dependency.subscriberPackageVersionId);
    return alias ? `${alias} (${dependency.subscriberPackageVersionId})` : dependency.subscriberPackageVersionId;
  }
  if (dependency.package2Id && dependency.versionNumber) {
    const alias = findAlias(dependency.package2Id);
    const base = alias ? `${alias} (${dependency.package2Id})` : dependency.package2Id;
    return `${base} version ${dependency.versionNumber}`;
  }
  return '<unknown dependency>';
}

/**
 * Build a {@link DependencyChange} from a version selection.
 *
 * @param oldAlias - The dependency's current alias/display name, before this change.
 * @param oldDependency - The dependency's current parsed state, before this change.
 * @param selectedValue - The selected {@link VersionChoice}'s value: either a pinned
 * `SubscriberPackageVersionId` (04t) or a non-pinned `package2Id|major.minor.patch.LATEST` spec.
 * @param getVersionAlias - Resolves a `SubscriberPackageVersionId` to its computed alias.
 * @param getPackage2Id - Resolves a `SubscriberPackageVersionId` to its owning `Package2Id`.
 * @returns The resulting change, with `isSameAsOld` set based on whether the selection matches
 * the dependency's current version.
 */
function buildChange(
  oldAlias: string,
  oldDependency: ParsedDependency,
  selectedValue: string,
  getVersionAlias: (id: string) => string | undefined,
  getPackage2Id: (id: string) => string | undefined,
): DependencyChange {
  // Pinned selection: value is a SubscriberPackageVersionId (04t)
  if (isSubscriberPackageVersionId(selectedValue)) {
    const newAlias = getVersionAlias(selectedValue) ?? selectedValue;
    const newPackage2Id = getPackage2Id(selectedValue);
    return {
      oldAlias,
      oldDependency,
      newAlias,
      newSubscriberPackageVersionId: selectedValue,
      newPackage2Id,
      isSameAsOld: selectedValue === oldDependency.subscriberPackageVersionId,
    };
  }

  // Non-pinned selection: value is "package2Id|major.minor.patch.LATEST"
  const [package2Id, versionNumber] = selectedValue.split('|');
  const newAlias = (getVersionAlias(package2Id) ?? package2Id) + '@' + versionNumber;
  return {
    oldAlias,
    oldDependency,
    newAlias,
    newPackage2Id: package2Id,
    newVersionNumber: versionNumber,
    isSameAsOld: package2Id === oldDependency.package2Id && versionNumber === oldDependency.versionNumber,
  };
}
