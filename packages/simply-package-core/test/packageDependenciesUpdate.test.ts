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
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { updatePackageDependencies, type DependencyUpdateEvent } from '../src/packageDependenciesUpdate.js';
import { buildVersionService, type PackageVersionService } from '../src/packageVersionService.js';
import type { DependencyChange } from '../src/schemas/manage/dependencyChange.js';
import type { ParsedDependency } from '../src/schemas/manage/parsedDependency.js';
import { buildProjectService, type SfdxProjectService } from '../src/sfdxProjectService.js';

vi.mock('../src/sfdxProjectService.js', () => ({ buildProjectService: vi.fn() }));
vi.mock('../src/packageVersionService.js', () => ({ buildVersionService: vi.fn() }));

const PKG = '0Ho000000000001AAA';
const OLD = '04t000000000001AAA';
const RELEASED = '04t000000000002AAA';
const OTHER_PKG = '0Ho000000000009AAA';

const managed: ParsedDependency = { package2Id: PKG, subscriberPackageVersionId: OLD } as ParsedDependency;

let applied: Map<string, DependencyChange[]> | undefined;
let ignoreList: string[];

function fakeProjectService(dependencies: ParsedDependency[]): SfdxProjectService {
  return {
    getDependenciesByDirectory: () => new Map([['force-app', dependencies]]),
    getDependenciesToIgnore: () => ignoreList,
    getBranchesWithReleasedVersions: () => ['release'],
    findAlias: (id: string) => (id === OLD ? 'Pkg@1.0.0-1' : undefined),
    resolveAlias: (alias: string) => alias,
    applyChanges: async (changes: Map<string, DependencyChange[]>) => {
      applied = changes;
    },
  };
}

const buildReleasedChoices = vi.fn(() => [{ name: 'Released 1.1.0-2', value: RELEASED, short: 'Pkg@1.1.0-2' }]);
const buildLatestChoices = vi.fn(() => [{ name: 'LATEST', value: `${PKG}|1.0.0.LATEST`, short: 'Pkg@1.0.0.LATEST' }]);
const buildInteractiveChoices = vi.fn(() => [
  { name: 'Released 1.1.0-2', value: RELEASED, short: 'Pkg@1.1.0-2' },
  { name: 'Current', value: OLD, short: 'Pkg@1.0.0-1' },
]);

const versionService = {
  enrichDependency: (dependency: ParsedDependency) => dependency,
  knowsAboutPackage: (id: string) => id === PKG,
  knowsAboutVersion: (id: string) => id === OLD || id === RELEASED,
  getVersionAlias: (id: string) => ({ [OLD]: 'Pkg@1.0.0-1', [RELEASED]: 'Pkg@1.1.0-2' })[id],
  getPackageAlias: (id: string) => (id === PKG ? 'Pkg' : undefined),
  getPackage2IdForVersion: () => PKG,
  buildReleasedChoices,
  buildLatestChoices,
  buildInteractiveChoices,
  findVersionById: () => undefined,
} as unknown as PackageVersionService;

const connection = {} as Connection;
const project = {} as SfProject;

function run(
  dependencies: ParsedDependency[],
  extra: Partial<Parameters<typeof updatePackageDependencies>[0]> = {},
): { events: DependencyUpdateEvent[]; result: ReturnType<typeof updatePackageDependencies> } {
  vi.mocked(buildProjectService).mockResolvedValue(fakeProjectService(dependencies));
  const events: DependencyUpdateEvent[] = [];
  const result = updatePackageDependencies({
    connection,
    project,
    mode: 'released',
    onDependency: (event) => events.push(event),
    ...extra,
  });
  return { events, result };
}

beforeEach(() => {
  vi.clearAllMocks();
  applied = undefined;
  ignoreList = [];
  vi.mocked(buildVersionService).mockResolvedValue(versionService);
});

describe('updatePackageDependencies', () => {
  it('moves a dependency to its latest released version, and writes the change', async () => {
    const { events, result } = run([managed]);

    await expect(result).resolves.toStrictEqual([
      { packageDirectory: 'force-app', changes: [{ oldAlias: 'Pkg@1.0.0-1', newAlias: 'Pkg@1.1.0-2', changed: true }] },
    ]);
    expect(events.map((event) => event.kind)).toStrictEqual(['reviewing', 'selected']);
    expect(applied?.get('force-app')?.[0]).toMatchObject({
      newSubscriberPackageVersionId: RELEASED,
      isSameAsOld: false,
    });
  });

  it('asks the Dev Hub only about the packages and versions the project depends on', async () => {
    await run([managed]).result;

    expect(buildVersionService).toHaveBeenCalledWith(connection, project, {
      package2Ids: [PKG],
      subscriberVersionIds: [OLD],
    });
  });

  it('leaves a dependency the Dev Hub does not own as it is', async () => {
    const foreign = { package2Id: OTHER_PKG, subscriberPackageVersionId: '04t000000000009AAA' } as ParsedDependency;
    const { events, result } = run([foreign]);

    await expect(result).resolves.toMatchObject([{ changes: [{ changed: false }] }]);
    expect(events.map((event) => event.kind)).toStrictEqual(['not-managed']);
    expect(applied?.get('force-app')?.[0]).toMatchObject({ isSameAsOld: true });
  });

  it('leaves a dependency with nothing to choose from as it is, and writes nothing for it', async () => {
    buildReleasedChoices.mockReturnValueOnce([]);
    const { events, result } = run([managed]);

    await expect(result).resolves.toMatchObject([{ changes: [{ changed: false }] }]);
    expect(events.map((event) => event.kind)).toStrictEqual(['reviewing', 'no-alternatives']);
    expect(applied?.get('force-app')).toStrictEqual([]);
  });

  it('keeps an ignored dependency on its current version, by package id or alias', async () => {
    ignoreList = ['Pkg'];
    const { events, result } = run([managed]);

    await expect(result).resolves.toMatchObject([{ changes: [{ changed: false }] }]);
    expect(events.map((event) => event.kind)).toStrictEqual(['reviewing', 'ignored']);
    expect(buildReleasedChoices).not.toHaveBeenCalled();
  });

  it('uses a non-pinned LATEST build in latest mode', async () => {
    const { result } = run([managed], { mode: 'latest' });

    // The unpinned alias is built from the package id, exactly as the command always has.
    await expect(result).resolves.toMatchObject([{ changes: [{ newAlias: `${PKG}@1.0.0.LATEST`, changed: true }] }]);
    expect(applied?.get('force-app')?.[0]).toMatchObject({ newPackage2Id: PKG, newVersionNumber: '1.0.0.LATEST' });
  });

  it('lets the caller pick in interactive mode', async () => {
    const selectVersion = vi.fn(async () => OLD);
    const { events, result } = run([managed], { mode: 'interactive', branch: 'feature/x', selectVersion });

    await expect(result).resolves.toMatchObject([{ changes: [{ newAlias: 'Pkg@1.0.0-1', changed: false }] }]);
    expect(selectVersion).toHaveBeenCalledWith(
      expect.objectContaining({ packageDisplayName: 'Pkg', packageDirectory: 'force-app' }),
    );
    expect(buildInteractiveChoices).toHaveBeenCalledWith(managed, 'feature/x', ['release']);
    expect(events.at(-1)).toMatchObject({ kind: 'selected', changed: false });
  });

  it('refuses interactive mode without a selectVersion, before reading anything', async () => {
    await expect(updatePackageDependencies({ connection, project, mode: 'interactive' })).rejects.toThrow(
      /interactive mode needs a selectVersion/,
    );
    expect(buildProjectService).not.toHaveBeenCalled();
  });

  it('reports the two slow stages in order', async () => {
    const stages: string[] = [];
    await run([managed], { onStage: (stage, status) => stages.push(`${stage}:${status}`) }).result;

    expect(stages).toStrictEqual([
      'analyzing-project:started',
      'analyzing-project:done',
      'loading-dev-hub:started',
      'loading-dev-hub:done',
    ]);
  });
});
