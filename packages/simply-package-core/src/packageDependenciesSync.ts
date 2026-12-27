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

import fs from 'node:fs';
import path from 'node:path';
import { SfError } from '@salesforce/core';
import {
  getPluginConfig,
  readSfdxProject,
  SFDX_PROJECT_FILE_NAME,
  type SfdxPackageDirectory,
  type SfdxPackageDirectoryDependency,
  type SfdxProject,
} from '@simplysf/simply-core';
import { serializeLike } from './jsonFormat.js';
import type { GitRunner } from './packageDependenciesClone.js';
import { isPackage2Id, isSubscriberPackageVersionId } from './packageUtils.js';
import { splitPackageAlias } from './packageVersionLookup.js';
import { readProjectSource } from './projectSource.js';

/**
 * What a sync did, or with `dryRun` would do, about one package.
 *
 * - `In sync`: both projects already use the same version.
 * - `Not in source`: only this project depends on it, and it was left alone.
 * - `Not in this project`: only the source depends on it, and it wasn't added.
 * - `Not an upgrade`: with `upgradeOnly`, the source's version isn't known to be newer, so this
 * project's was kept.
 * - `Ignored`: listed in `plugins.simply.dependencies.ignore`.
 * - `Own package`: a package this project builds itself, whose version isn't the source's to set.
 */
export type DependencySyncStatus =
  | 'Updated'
  | 'Added'
  | 'Removed'
  | 'Would update'
  | 'Would add'
  | 'Would remove'
  | 'In sync'
  | 'Not in source'
  | 'Not in this project'
  | 'Not an upgrade'
  | 'Ignored'
  | 'Own package';

/** One package's row in the result. */
export type DependencySyncRow = {
  /** The package's name, or its ID when no alias names it. */
  package: string;
  /** The package directory's path. Left out for a package this project doesn't have. */
  packageDirectory?: string;
  /** The version this project had. */
  from?: string;
  /** The source's version. */
  to?: string;
  status: DependencySyncStatus;
  /** Set when the source's version is lower than the one it replaces. */
  lowerVersion?: true;
};

export type DependencySyncResult = {
  /** Where the source's project file was read from. */
  source: string;
  /** The commit that was read, when the source is a git URL. */
  commit?: string;
  /** Whether `sfdx-project.json` was written. Always `false` with `dryRun`. */
  written: boolean;
  rows: DependencySyncRow[];
};

export type SyncPackageDependenciesOptions = {
  /** The directory holding the `sfdx-project.json` to update. */
  projectDir: string;
  /** The project to match: a local folder, relative to the working directory, or a git URL. */
  source: string;
  /** Branch, tag, or full commit SHA to read. Git URLs only. Default: the remote's default branch. */
  sourceRef?: string;
  /** Folder inside the source that holds its `sfdx-project.json`. Default: its root. */
  sourcePath?: string;
  /** Read dependencies only from the source package directory with this `package` name. */
  sourcePackage?: string;
  /** Change only the package directories with these `package` names. Default: all of them. */
  packages?: string[];
  /**
   * Change a version only when the source's is newer. One that can't be compared, such as a bare ID
   * no alias names, is left alone. Doesn't affect `addMissing` or `removeExtra`. Default: `false`.
   */
  upgradeOnly?: boolean;
  /** Also add packages that only the source depends on. Default: `false`. */
  addMissing?: boolean;
  /** Also remove packages that the source doesn't depend on. Default: `false`. */
  removeExtra?: boolean;
  /** Plan only; write nothing. Default: `false`. */
  dryRun?: boolean;
  /** Default: runs the `git` on `PATH`. */
  git?: GitRunner;
};

type Aliases = Record<string, string>;
type Dependency = SfdxPackageDirectoryDependency & { package: string };

/** What identifies a package across two projects. Each part is there only when it's known. */
type PackageIdentity = { name?: string; packageId?: string; versionId?: string };

/** One package the source depends on, with each distinct version it's listed at. */
type SourcePackage = {
  identity: PackageIdentity;
  entries: Array<{ dependency: Dependency; directory: string }>;
};

/** The 15-character form of an ID. The other three only encode its letter case. */
const shortId = (id: string): string => id.slice(0, 15);

const aliasTarget = (aliases: Aliases, alias: string): string | undefined =>
  Object.hasOwn(aliases, alias) ? aliases[alias] : undefined;

const findAlias = (aliases: Aliases, id: string): string | undefined =>
  Object.keys(aliases).find((alias) => shortId(aliases[alias]) === shortId(id));

/** Works out which package a `package` value (an alias or an ID) refers to. */
function identify(packageRef: string, aliases: Aliases): PackageIdentity {
  const id = aliasTarget(aliases, packageRef) ?? packageRef;
  const isBareId = isPackage2Id(packageRef) || isSubscriberPackageVersionId(packageRef);
  const alias = isBareId ? findAlias(aliases, packageRef) : packageRef;
  const name = alias === undefined ? undefined : splitPackageAlias(alias).name;

  // A pinned `fflib@3.0.0-1` only has a version ID of its own; the package's comes from `fflib`.
  const nameTarget = name === undefined ? undefined : aliasTarget(aliases, name);
  const packageId = [id, nameTarget].find((candidate) => candidate !== undefined && isPackage2Id(candidate));
  return {
    name,
    packageId: packageId && shortId(packageId),
    versionId: isSubscriberPackageVersionId(id) ? shortId(id) : undefined,
  };
}

/**
 * Whether two entries are the same package. Package IDs decide it when both are known, so two
 * packages that only share a name aren't mixed up.
 */
function isSamePackage(a: PackageIdentity, b: PackageIdentity): boolean {
  if (a.packageId !== undefined && b.packageId !== undefined) return a.packageId === b.packageId;
  if (a.versionId !== undefined && a.versionId === b.versionId) return true;
  return a.name !== undefined && a.name === b.name;
}

/** A value that's equal for two entries exactly when they ask for the same version. */
function versionKey(dependency: Dependency, aliases: Aliases): string {
  const { versionId } = identify(dependency.package, aliases);
  if (versionId !== undefined) return versionId;
  return dependency.versionNumber === undefined
    ? dependency.package
    : `${dependency.versionNumber}|${dependency.branch ?? ''}`;
}

/** An entry's version as shown to the user. */
function describeVersion(dependency: Dependency, aliases: Aliases): string {
  if (dependency.versionNumber !== undefined) {
    return dependency.branch ? `${dependency.versionNumber} (${dependency.branch})` : dependency.versionNumber;
  }
  const written = splitPackageAlias(dependency.package).version;
  if (written !== undefined) return written;

  const id = aliasTarget(aliases, dependency.package) ?? dependency.package;
  const versioned = Object.keys(aliases).find(
    (alias) => shortId(aliases[alias]) === shortId(id) && splitPackageAlias(alias).version !== undefined,
  );
  return versioned === undefined ? id : splitPackageAlias(versioned).version!;
}

/** Whether version `to` is lower than `from`. `false` when either can't be read as a version. */
function isLowerVersion(from: string, to: string): boolean {
  const parse = (version: string): number[] | undefined => {
    const match = /^(\d+)\.(\d+)(?:\.(\d+)(?:[.-](\d+))?)?/.exec(version);
    // `5.2` is the way a managed package writes 5.2.0. A missing build stays unknown.
    return match ? [match[1], match[2], match[3] ?? '0', match[4] ?? NaN].map(Number) : undefined;
  };
  const [before, after] = [parse(from), parse(to)];
  if (!before || !after) return false;
  // A part that either version leaves open, such as the build in `1.8.0.LATEST`, can't settle it.
  const index = before.findIndex((part, i) => part !== after[i]);
  return index !== -1 && after[index] < before[index];
}

/** Whether version `to` is certain to be newer than `from`. */
function isUpgrade(from: string, to: string): boolean {
  // The latest build of a version is never older than a numbered build of it.
  const numbered = /^(\d+\.\d+\.\d+)[.-]\d+$/.exec(from);
  return isLowerVersion(to, from) || (numbered !== null && to === `${numbered[1]}.LATEST`);
}

const dependenciesOf = (directory: SfdxPackageDirectory): Dependency[] =>
  (directory.dependencies ?? []).filter(
    (dependency): dependency is Dependency => typeof dependency.package === 'string' && dependency.package !== '',
  );

const nameOf = (directory: SfdxPackageDirectory): string => directory.package ?? directory.path ?? '?';

/** The package directories with these `package` names, or all of them when no names are given. */
function selectDirectories(
  project: SfdxProject,
  names: string[] | undefined,
  location: string,
): SfdxPackageDirectory[] {
  if (names === undefined || names.length === 0) return project.packageDirectories;
  const known = project.packageDirectories.flatMap((directory) => (directory.package ? [directory.package] : []));
  for (const name of names) {
    if (!known.includes(name)) {
      throw new SfError(
        `No package directory in ${location} has the package name "${name}". ${
          known.length > 0 ? `Its packages are: ${known.join(', ')}.` : 'None of its directories name a package.'
        }`,
        'PackageDirectoryNotFoundError',
      );
    }
  }
  return project.packageDirectories.filter((directory) => names.includes(directory.package ?? ''));
}

/** The one directory that `addMissing` adds to when the caller didn't name any. */
function directoryToAddTo(project: SfdxProject): SfdxPackageDirectory {
  const directories = project.packageDirectories;
  const tiers = [
    directories.filter((directory) => directory.package),
    directories.filter((directory) => directory.dependencies),
    directories,
  ];
  const candidates = tiers.find((tier) => tier.length > 0) ?? [];
  if (candidates.length !== 1) {
    throw new SfError(
      `Adding missing packages needs to know which package to add them to: ${candidates.map(nameOf).join(', ')}.`,
      'PackageRequiredError',
    );
  }
  return candidates[0];
}

/** The source's dependencies, one item per package, in the order they're first listed. */
function collectSourcePackages(directories: SfdxPackageDirectory[], aliases: Aliases): SourcePackage[] {
  const packages: SourcePackage[] = [];
  for (const directory of directories) {
    for (const dependency of dependenciesOf(directory)) {
      const identity = identify(dependency.package, aliases);
      let found = packages.find((candidate) => isSamePackage(candidate.identity, identity));
      if (!found) {
        found = { identity, entries: [] };
        packages.push(found);
      }
      const key = versionKey(dependency, aliases);
      if (!found.entries.some((entry) => versionKey(entry.dependency, aliases) === key)) {
        found.entries.push({ dependency, directory: nameOf(directory) });
      }
    }
  }
  return packages;
}

type PlanOptions = Pick<
  SyncPackageDependenciesOptions,
  'sourcePackage' | 'packages' | 'upgradeOnly' | 'addMissing' | 'removeExtra' | 'dryRun'
> & {
  /** What to call the source in error messages. */
  sourceLocation: string;
};

/** The state of one plan, shared by the helpers below. `project` is a copy that's edited in place. */
type Plan = {
  project: SfdxProject;
  /** The project's aliases before the plan. */
  aliases: Aliases;
  sourceAliases: Aliases;
  sourcePackages: SourcePackage[];
  sourceLocation: string;
  isIgnored: (identity: PackageIdentity) => boolean;
  isOwn: (identity: PackageIdentity) => boolean;
  rows: DependencySyncRow[];
  conflicts: Set<string>;
  /** Aliases that entries used before they were changed or removed. */
  releasedAliases: Set<string>;
  /** Aliases to copy from the source, with the entries that use them. */
  copiedAliases: Map<string, { id: string; users: Set<SfdxPackageDirectoryDependency> }>;
};

/** Every version the source lists a package at, as shown to the user. */
const describeVersions = (plan: Plan, { entries }: SourcePackage): string =>
  entries.map(({ dependency }) => describeVersion(dependency, plan.sourceAliases)).join(', ');

/** The one version the source uses, or `undefined`, with a conflict recorded, when there are several. */
function singleVersion(plan: Plan, sourcePackage: SourcePackage): Dependency | undefined {
  const { entries, identity } = sourcePackage;
  if (entries.length === 1) return entries[0].dependency;
  const versions = entries
    .map(({ dependency, directory }) => `${describeVersion(dependency, plan.sourceAliases)} (${directory})`)
    .join(', ');
  plan.conflicts.add(
    `${plan.sourceLocation} depends on ${identity.name ?? entries[0].dependency.package} at more than one version: ${versions}. Choose one of its packages to read from.`,
  );
  return undefined;
}

/** Points `entry` at the source's version, noting which aliases that needs. */
function setVersion(plan: Plan, entry: SfdxPackageDirectoryDependency, from: Dependency): void {
  const id = aliasTarget(plan.sourceAliases, from.package) ?? from.package;
  if (!isPackage2Id(id) && !isSubscriberPackageVersionId(id)) {
    plan.conflicts.add(`${plan.sourceLocation} has no packageAliases entry for "${from.package}".`);
    return;
  }

  // An alias this project already has for the same ID is used as it is.
  const isAlias = from.package !== id;
  const hasSameAlias = shortId(aliasTarget(plan.aliases, from.package) ?? '') === shortId(id);
  const existing = isAlias && !hasSameAlias ? findAlias(plan.aliases, id) : undefined;
  const packageRef = existing ?? from.package;

  entry.package = packageRef;
  for (const key of ['versionNumber', 'branch'] as const) {
    if (from[key] === undefined) delete entry[key];
    else entry[key] = from[key];
  }

  if (isAlias && existing === undefined && !hasSameAlias) {
    const copied = plan.copiedAliases.get(packageRef) ?? { id, users: new Set() };
    copied.users.add(entry);
    plan.copiedAliases.set(packageRef, copied);
  }
}

/** Brings one directory's existing entries in line with the source, and records a row for each. */
function syncDirectory(plan: Plan, directory: SfdxPackageDirectory, options: PlanOptions): void {
  const removed = new Set<SfdxPackageDirectoryDependency>();

  for (const entry of dependenciesOf(directory)) {
    const identity = identify(entry.package, plan.aliases);
    const row: DependencySyncRow = {
      package: identity.name ?? entry.package,
      packageDirectory: directory.path,
      from: describeVersion(entry, plan.aliases),
      status: 'In sync',
    };
    plan.rows.push(row);

    const match = plan.sourcePackages.find((candidate) => isSamePackage(candidate.identity, identity));
    if (plan.isOwn(identity)) {
      row.status = 'Own package';
    } else if (plan.isIgnored(identity)) {
      row.status = 'Ignored';
    } else if (!match) {
      row.status = 'Not in source';
      if (options.removeExtra) {
        row.status = options.dryRun ? 'Would remove' : 'Removed';
        plan.releasedAliases.add(entry.package);
        removed.add(entry);
      }
    } else {
      const current = versionKey(entry, plan.aliases);
      const same = match.entries.find(
        ({ dependency }) => versionKey(dependency, plan.sourceAliases) === current,
      )?.dependency;
      const isKept =
        !same &&
        options.upgradeOnly &&
        !match.entries.some(({ dependency }) => isUpgrade(row.from!, describeVersion(dependency, plan.sourceAliases)));
      if (isKept) {
        row.to = describeVersions(plan, match);
        row.status = 'Not an upgrade';
        continue;
      }
      const wanted = same ?? singleVersion(plan, match);
      if (wanted) {
        row.to = describeVersion(wanted, plan.sourceAliases);
      }
      if (wanted && !same) {
        row.status = options.dryRun ? 'Would update' : 'Updated';
        if (isLowerVersion(row.from!, row.to!)) row.lowerVersion = true;
        plan.releasedAliases.add(entry.package);
        setVersion(plan, entry, wanted);
      }
    }
  }

  if (removed.size > 0) {
    directory.dependencies = directory.dependencies!.filter((entry) => !removed.has(entry));
  }
}

/** The source packages that `directories` don't have, leaving out the project's own and ignored ones. */
function missingFrom(plan: Plan, original: SfdxPackageDirectory[]): SourcePackage[] {
  const present = original.flatMap(dependenciesOf).map((entry) => identify(entry.package, plan.aliases));
  return plan.sourcePackages.filter(
    ({ identity }) =>
      !present.some((candidate) => isSamePackage(candidate, identity)) &&
      !plan.isOwn(identity) &&
      !plan.isIgnored(identity),
  );
}

/**
 * Adds the source packages a directory doesn't have. Salesforce installs dependencies in listed
 * order, so each goes right after the closest entry that comes before it in the source.
 */
function addMissingTo(plan: Plan, directory: SfdxPackageDirectory, missing: SourcePackage[], dryRun?: boolean): void {
  const entries = [...(directory.dependencies ?? [])];
  // The entry each source package has here, filled in as packages are added.
  const placed = new Map<SourcePackage, SfdxPackageDirectoryDependency>();
  const aliases = { ...plan.aliases, ...Object.fromEntries([...plan.copiedAliases].map(([k, v]) => [k, v.id])) };
  for (const entry of dependenciesOf(directory)) {
    const identity = identify(entry.package, aliases);
    const match = plan.sourcePackages.find((candidate) => isSamePackage(candidate.identity, identity));
    if (match) placed.set(match, entry);
  }

  for (const sourcePackage of missing) {
    const wanted = singleVersion(plan, sourcePackage);
    if (!wanted) continue;

    const before = plan.sourcePackages.slice(0, plan.sourcePackages.indexOf(sourcePackage));
    const previous = before.findLast((candidate) => placed.has(candidate));
    const entry: SfdxPackageDirectoryDependency = {};
    entries.splice(previous ? entries.indexOf(placed.get(previous)!) + 1 : 0, 0, entry);
    placed.set(sourcePackage, entry);
    setVersion(plan, entry, wanted);
    plan.rows.push({
      package: sourcePackage.identity.name ?? wanted.package,
      packageDirectory: directory.path,
      to: describeVersion(wanted, plan.sourceAliases),
      status: dryRun ? 'Would add' : 'Added',
    });
  }
  directory.dependencies = entries;
}

/** Copies the aliases the new entries need, and drops version aliases that nothing uses any more. */
function updateAliases(plan: Plan): void {
  const { project, aliases, sourceAliases } = plan;
  const updated = { ...aliases };
  const inUse = (alias: string, except?: Set<SfdxPackageDirectoryDependency>): boolean =>
    project.packageDirectories.some(
      (directory) =>
        directory.package === alias ||
        dependenciesOf(directory).some((entry) => entry.package === alias && !except?.has(entry)),
    );

  for (const [alias, { id, users }] of plan.copiedAliases) {
    const current = aliasTarget(aliases, alias);
    // An alias may be pointed somewhere else only when every entry that used it is moving with it.
    if (current !== undefined && (inUse(alias, users) || !plan.releasedAliases.has(alias))) {
      plan.conflicts.add(
        `The alias "${alias}" is ${current} in this project, but ${id} in ${plan.sourceLocation}. Rename one of them.`,
      );
      continue;
    }
    updated[alias] = id;

    const { name } = splitPackageAlias(alias);
    const packageId = aliasTarget(sourceAliases, name);
    if (packageId !== undefined && isPackage2Id(packageId) && !Object.hasOwn(updated, name)) updated[name] = packageId;
  }

  for (const alias of plan.releasedAliases) {
    if (isSubscriberPackageVersionId(updated[alias] ?? '') && !inUse(alias)) delete updated[alias];
  }

  project.packageAliases = Object.fromEntries(Object.entries(updated).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Works out what a sync changes, without touching the disk or either argument.
 *
 * @param target - The project to bring in line.
 * @param source - The project to match.
 * @returns A row per package, and the target as it should be, or `undefined` when nothing changes.
 * @throws {SfError} `PackageDirectoryNotFoundError`, `PackageRequiredError`, or
 * `DependencySyncConflictError`, which lists every conflict.
 */
export function planDependencySync(
  target: SfdxProject,
  source: SfdxProject,
  options: PlanOptions,
): { rows: DependencySyncRow[]; project?: SfdxProject } {
  const project = structuredClone(target);
  const aliases = target.packageAliases ?? {};
  const sourceAliases = source.packageAliases ?? {};
  const sourceDirectories = selectDirectories(
    source,
    options.sourcePackage === undefined ? undefined : [options.sourcePackage],
    options.sourceLocation,
  );

  const matcher = (refs: string[]): Plan['isOwn'] => {
    const identities = refs.map((ref) => identify(ref, aliases));
    return (identity) => identities.some((candidate) => isSamePackage(candidate, identity));
  };
  const plan: Plan = {
    project,
    aliases,
    sourceAliases,
    sourcePackages: collectSourcePackages(sourceDirectories, sourceAliases),
    sourceLocation: options.sourceLocation,
    isIgnored: matcher(getPluginConfig<string[]>(target, 'plugins.simply.dependencies.ignore') ?? []),
    isOwn: matcher(target.packageDirectories.flatMap((directory) => (directory.package ? [directory.package] : []))),
    rows: [],
    conflicts: new Set(),
    releasedAliases: new Set(),
    copiedAliases: new Map(),
  };

  const location = 'this project';
  const directories = selectDirectories(project, options.packages, location);
  const originals = selectDirectories(target, options.packages, location);
  const addTo = options.addMissing ? (options.packages?.length ? directories : [directoryToAddTo(project)]) : [];

  for (const directory of directories) {
    syncDirectory(plan, directory, options);
    if (addTo.includes(directory)) {
      const missing = missingFrom(plan, [originals[directories.indexOf(directory)]]);
      if (missing.length > 0) addMissingTo(plan, directory, missing, options.dryRun);
    }
  }
  if (!options.addMissing) {
    for (const sourcePackage of missingFrom(plan, originals)) {
      const { identity, entries } = sourcePackage;
      plan.rows.push({
        package: identity.name ?? entries[0].dependency.package,
        to: describeVersions(plan, sourcePackage),
        status: 'Not in this project',
      });
    }
  }

  const changed = plan.releasedAliases.size > 0 || plan.rows.some((row) => /add/i.test(row.status));
  if (changed) updateAliases(plan);
  if (plan.conflicts.size > 0) {
    throw new SfError(
      `The dependencies can't be synchronized, so nothing was changed:\n${[...plan.conflicts].map((conflict) => `- ${conflict}`).join('\n')}`,
      'DependencySyncConflictError',
    );
  }
  return { rows: plan.rows, project: changed ? project : undefined };
}

/**
 * Brings a project's package dependencies in line with another project's, read from a local folder
 * or a git repository. By default only the versions of packages both projects depend on change. No
 * org is used: the source's `sfdx-project.json` already has every version and ID that's needed.
 *
 * This is the engine behind `sf simply package dependencies sync`.
 *
 * @returns A row per package, and where the source was read from.
 * @throws {SfError} When the source can't be read, a named package directory doesn't exist, or the
 * two projects conflict. Nothing is written in any of those cases.
 */
export async function syncPackageDependencies(options: SyncPackageDependenciesOptions): Promise<DependencySyncResult> {
  const target = await readSfdxProject(options.projectDir);
  const source = await readProjectSource({
    source: options.source,
    ref: options.sourceRef,
    path: options.sourcePath,
    git: options.git,
  });
  const { rows, project } = planDependencySync(target, source.project, {
    ...options,
    sourceLocation: source.location,
  });

  const written = project !== undefined && !options.dryRun;
  if (written) {
    const filePath = path.join(options.projectDir, SFDX_PROJECT_FILE_NAME);
    const original = await fs.promises.readFile(filePath, 'utf8');
    await fs.promises.writeFile(filePath, serializeLike(original, project), 'utf8');
  }
  return { source: source.location, commit: source.commit, written, rows };
}
