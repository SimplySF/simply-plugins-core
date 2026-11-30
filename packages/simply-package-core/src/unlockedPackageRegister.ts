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

import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Connection, SfProject } from '@salesforce/core';
import { Package } from '@salesforce/packaging';

export type RegisterUnlockedPackageOptions = {
  /** A Dev Hub connection. */
  connection: Connection;
  project: SfProject;
  /** The package's name, which also becomes its alias in `sfdx-project.json`. */
  name: string;
  /** The package directory, relative to the project root, e.g. `sfdx-source/mypf`. */
  path: string;
  description?: string;
  /** A Dev Hub username to email when a package version build fails. */
  errorNotificationUsername?: string;
  /** Create the package without the project's namespace. Defaults to `false`. */
  noNamespace?: boolean;
  /** Create an org-dependent unlocked package. Defaults to `false`. */
  orgDependent?: boolean;
};

export type RegisterUnlockedPackageResult = {
  /** The new package's `0Ho` id. */
  packageId: string;
  /** The `packageAliases` key that now points at it: the package's name. */
  alias: string;
  /** What was written to the package directory, beyond the alias. Empty when it already named the package. */
  packageDirectoryUpdate: 'none' | 'filled-in' | 'added';
};

/** What `Package.create` would have written for a new package, kept here so the defaults match. */
const NEW_PACKAGE_VERSION_NAME = 'ver 0.1';
const NEW_PACKAGE_VERSION_NUMBER = '0.1.0.NEXT';

type PackageDirectoryJson = Record<string, unknown> & { path?: string; package?: string; default?: boolean };
type ProjectJson = Record<string, unknown> & {
  packageDirectories?: PackageDirectoryJson[];
  packageAliases?: Record<string, string>;
};

/** `sfdx-project.json` paths are forward-slashed, but a caller on Windows may pass backslashes. */
const normalizePath = (value: string): string => {
  let normalized = value.replaceAll('\\', '/');
  while (normalized.endsWith('/')) normalized = normalized.slice(0, -1);
  return normalized;
};

/** The indentation of the first indented line, or two spaces when there is none. */
function detectIndentation(text: string): string | number {
  for (const line of text.split(/\r?\n/)) {
    const match = /^([ \t]+)\S/.exec(line);
    if (match) return match[1];
  }
  return 2;
}

/**
 * Registers a 2GP unlocked package in the Dev Hub for one of the project's package directories,
 * and records it in `sfdx-project.json`.
 *
 * `Package.create` rewrites `sfdx-project.json` itself, and gets it wrong for a directory that
 * already names a package: it appends a second entry for the same path rather than updating the
 * one that is there, and re-serializes the whole file. So the file's original text is restored
 * afterwards and only the minimum is written to it: the alias, plus `package`/`versionName`/
 * `versionNumber` where the directory doesn't have them yet, in the file's own indentation and line
 * endings.
 *
 * Refused before anything is created in the Dev Hub: a `path` that belongs to a different package,
 * and a `name` that already has an alias (it is most likely registered already).
 *
 * @returns The new package's id, and what changed in `sfdx-project.json`.
 */
export async function registerUnlockedPackage(
  options: RegisterUnlockedPackageOptions,
): Promise<RegisterUnlockedPackageResult> {
  const projectFile = path.join(options.project.getPath(), 'sfdx-project.json');
  const original = await fs.readFile(projectFile, 'utf8');
  const json = JSON.parse(original) as ProjectJson;
  const directories = json.packageDirectories ?? [];
  const target = normalizePath(options.path);
  const existing = directories.find((dir) => typeof dir.path === 'string' && normalizePath(dir.path) === target);

  if (existing?.package !== undefined && existing.package !== options.name) {
    throw new Error(
      `The package directory "${target}" already belongs to the package "${existing.package}", so "${options.name}" was not created.`,
    );
  }
  const existingAlias = json.packageAliases?.[options.name];
  if (existingAlias !== undefined) {
    throw new Error(
      `sfdx-project.json already has an alias "${options.name}" (${existingAlias}). The package looks registered already, so another one was not created.`,
    );
  }

  const { Id: packageId } = await Package.create(options.connection, options.project, {
    name: options.name,
    description: options.description ?? '',
    noNamespace: options.noNamespace ?? false,
    orgDependent: options.orgDependent ?? false,
    packageType: 'Unlocked',
    // Optional in the Dev Hub; the typing requires a string, and undefined is simply left out of the request.
    errorNotificationUsername: options.errorNotificationUsername as string,
    path: target,
  });

  // From here on the package exists in the Dev Hub. The file is rewritten from its original text,
  // whatever Package.create wrote to it.
  let packageDirectoryUpdate: RegisterUnlockedPackageResult['packageDirectoryUpdate'] = 'none';
  if (existing === undefined) {
    directories.push({
      path: target,
      // Package.create's own rule: the new directory is the default when nothing else is.
      default: !directories.some((dir) => dir.default === true),
      package: options.name,
      versionName: NEW_PACKAGE_VERSION_NAME,
      versionNumber: NEW_PACKAGE_VERSION_NUMBER,
      ...(options.description === undefined ? {} : { versionDescription: options.description }),
    });
    json.packageDirectories = directories;
    packageDirectoryUpdate = 'added';
  } else if (existing.package === undefined) {
    existing.package = options.name;
    existing.versionName ??= NEW_PACKAGE_VERSION_NAME;
    existing.versionNumber ??= NEW_PACKAGE_VERSION_NUMBER;
    if (options.description !== undefined) existing.versionDescription ??= options.description;
    packageDirectoryUpdate = 'filled-in';
  }
  json.packageAliases = { ...(json.packageAliases ?? {}), [options.name]: packageId };

  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const serialized = JSON.stringify(json, null, detectIndentation(original)).replaceAll('\n', eol);
  await fs.writeFile(projectFile, `${serialized}${original.endsWith('\n') ? eol : ''}`, 'utf8');
  // The project's cached copy is the one Package.create wrote; read the file back so it matches.
  options.project.getSfProjectJson().refreshSync();

  return { packageId, alias: options.name, packageDirectoryUpdate };
}
