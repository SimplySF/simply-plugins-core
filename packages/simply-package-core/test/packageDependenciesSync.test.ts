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

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SfdxProject } from '@simplysf/simply-core';
import { planDependencySync, syncPackageDependencies } from '../src/packageDependenciesSync.js';
import { isGitUrl } from '../src/projectSource.js';

type Dependency = { package: string; versionNumber?: string; branch?: string };
type Aliases = Record<string, string>;

/** A realistic 18-character ID: `id('0Ho', 'A1')`. */
const id = (prefix: '0Ho' | '04t', suffix: string): string => `${prefix}${suffix.padStart(12, '0')}AAA`;

/** A project whose one package directory is `force-app`, building `my-app`. */
const project = (dependencies: Dependency[], packageAliases: Aliases = {}, extra: object = {}): SfdxProject => ({
  packageDirectories: [{ path: 'force-app', default: true, package: 'my-app', dependencies }],
  packageAliases,
  ...extra,
});

/** The project most tests sync from: `lib` pinned at 2.0.0-1, and `core` at 1.8.0.LATEST. */
const source = (): SfdxProject => ({
  packageDirectories: [
    {
      path: 'src',
      package: 'release',
      dependencies: [{ package: 'lib@2.0.0-1' }, { package: 'core', versionNumber: '1.8.0.LATEST' }],
    },
  ],
  packageAliases: { lib: id('0Ho', 'L'), 'lib@2.0.0-1': id('04t', 'L2'), core: id('0Ho', 'C') },
});

const plan = (
  target: SfdxProject,
  from: SfdxProject,
  options: Partial<Parameters<typeof planDependencySync>[2]> = {},
): ReturnType<typeof planDependencySync> => planDependencySync(target, from, { sourceLocation: 'source', ...options });

const dependenciesIn = (result: ReturnType<typeof planDependencySync>, index = 0): unknown =>
  result.project?.packageDirectories[index].dependencies;

describe('planDependencySync', () => {
  it('moves a pinned dependency to the source version and swaps its alias', () => {
    const target = project([{ package: 'lib@1.0.0-1' }], { 'lib@1.0.0-1': id('04t', 'L1') });
    const before = structuredClone(target);
    const result = plan(target, source());

    expect(dependenciesIn(result)).toEqual([{ package: 'lib@2.0.0-1' }]);
    expect(result.project?.packageAliases).toEqual({ lib: id('0Ho', 'L'), 'lib@2.0.0-1': id('04t', 'L2') });
    expect(result.rows).toEqual([
      { package: 'lib', packageDirectory: 'force-app', from: '1.0.0-1', to: '2.0.0-1', status: 'Updated' },
      { package: 'core', to: '1.8.0.LATEST', status: 'Not in this project' },
    ]);
    expect(target).toEqual(before);
  });

  it('changes nothing on a second run', () => {
    const target = project([{ package: 'lib@1.0.0-1' }], { 'lib@1.0.0-1': id('04t', 'L1') });
    const once = plan(target, source(), { addMissing: true });
    const twice = plan(once.project!, source(), { addMissing: true });
    expect(twice.project).toBeUndefined();
    expect(twice.rows.map((row) => row.status)).toEqual(['In sync', 'In sync']);
  });

  it('switches between pinned and unpinned, including the branch', () => {
    const pinned = project([{ package: 'lib@2.0.0-1' }], { 'lib@2.0.0-1': id('04t', 'L2') });
    const unpinned = project([{ package: 'lib', versionNumber: '2.1.0.LATEST', branch: 'dev' }], {
      lib: id('0Ho', 'L'),
    });
    expect(dependenciesIn(plan(pinned, unpinned))).toEqual([
      { package: 'lib', versionNumber: '2.1.0.LATEST', branch: 'dev' },
    ]);
    const back = plan(unpinned, pinned);
    expect(dependenciesIn(back)).toEqual([{ package: 'lib@2.0.0-1' }]);
    expect(back.rows[0]).toMatchObject({ from: '2.1.0.LATEST (dev)', to: '2.0.0-1', lowerVersion: true });
  });

  it.each([
    ['1.9.0.LATEST', '1.8.0.LATEST', true],
    ['1.8.0.LATEST', '1.10.0.LATEST', undefined],
    ['1.8.0.LATEST', '1.8.0.4', undefined],
    ['1.8.0.12', '1.8.0.4', true],
  ])('from %s to %s, lowerVersion is %s', (from, to, lower) => {
    const at = (versionNumber: string): SfdxProject =>
      project([{ package: 'core', versionNumber }], { core: id('0Ho', 'C') });
    expect(plan(at(from), at(to)).rows[0].lowerVersion).toBe(lower);
  });

  it.each([
    ['1.8.0.LATEST', '1.9.0.LATEST', 'Updated'],
    ['1.8.0.4', '1.8.0.12', 'Updated'],
    ['1.8.0.4', '1.8.0.LATEST', 'Updated'],
    ['1.9.0.LATEST', '1.8.0.LATEST', 'Not an upgrade'],
    // Either of these could be the older build.
    ['1.8.0.LATEST', '1.8.0.4', 'Not an upgrade'],
    ['1.8.0.4', '1.8.0.RELEASED', 'Not an upgrade'],
  ])('with upgradeOnly, from %s to %s is %s', (from, to, status) => {
    const at = (versionNumber: string): SfdxProject =>
      project([{ package: 'core', versionNumber }], { core: id('0Ho', 'C') });
    const result = plan(at(from), at(to), { upgradeOnly: true });
    expect(result.rows[0]).toMatchObject({ from, to, status });
    expect(result.project === undefined).toBe(status === 'Not an upgrade');
  });

  it('with upgradeOnly, compares managed package versions and leaves an unnamed ID alone', () => {
    const at = (version: string, suffix: string): SfdxProject =>
      project([{ package: `lib@${version}` }], { [`lib@${version}`]: id('04t', suffix) });
    expect(plan(at('5.2', 'L1'), at('5.2.1', 'L2'), { upgradeOnly: true }).rows[0].status).toBe('Updated');

    const bare = project([{ package: id('04t', 'L1') }], { lib: id('04t', 'L1') });
    expect(plan(bare, at('5.2', 'L2'), { upgradeOnly: true }).rows[0].status).toBe('Not an upgrade');
  });

  it('matches by package ID when the two projects use different names, keeping the local name', () => {
    const target = project([{ package: 'my-core', versionNumber: '1.0.0.LATEST' }], { 'my-core': id('0Ho', 'C') });
    const result = plan(target, source());
    expect(dependenciesIn(result)).toEqual([{ package: 'my-core', versionNumber: '1.8.0.LATEST' }]);
    expect(result.project?.packageAliases).toEqual({ 'my-core': id('0Ho', 'C') });
  });

  it('does not match two packages that only share a name', () => {
    const target = project([{ package: 'core', versionNumber: '1.0.0.LATEST' }], { core: id('0Ho', 'OTHER') });
    const result = plan(target, source());
    expect(result.project).toBeUndefined();
    expect(result.rows.map(({ package: name, status }) => [name, status])).toEqual([
      ['core', 'Not in source'],
      ['lib', 'Not in this project'],
      ['core', 'Not in this project'],
    ]);
  });

  it('leaves an entry as written when the version is the same under another spelling', () => {
    // A bare 15-character ID here, an 18-character one behind an alias in the source.
    const target = project([{ package: id('04t', 'L2').slice(0, 15) }]);
    const result = plan(target, source());
    expect(result.project).toBeUndefined();
    expect(result.rows[0].status).toBe('In sync');
  });

  it('removes what the source does not have only when asked to', () => {
    const target = project([{ package: 'lib@2.0.0-1' }, { package: 'extra@1.0' }], {
      'lib@2.0.0-1': id('04t', 'L2'),
      'extra@1.0': id('04t', 'E'),
    });
    expect(plan(target, source()).project).toBeUndefined();

    const result = plan(target, source(), { removeExtra: true });
    expect(dependenciesIn(result)).toEqual([{ package: 'lib@2.0.0-1' }]);
    expect(result.project?.packageAliases).toEqual({ 'lib@2.0.0-1': id('04t', 'L2') });
    expect(result.rows[1]).toMatchObject({ package: 'extra', status: 'Removed' });
  });

  it('adds missing packages where the source order puts them', () => {
    const names = ['a', 'b', 'c', 'd'];
    const aliases = Object.fromEntries(names.map((name) => [name, id('0Ho', name)]));
    const at = (list: string[]): SfdxProject =>
      project(
        list.map((name) => ({ package: name, versionNumber: '1.0.0.LATEST' })),
        aliases,
      );
    // `x` is only here, and stays put.
    const target = at(['x', 'c', 'b']);
    target.packageAliases = { ...aliases, x: id('0Ho', 'x') };
    const result = plan(target, at(names), { addMissing: true });
    expect((dependenciesIn(result) as Dependency[]).map((entry) => entry.package)).toEqual(['a', 'x', 'c', 'd', 'b']);
  });

  it('never changes, adds, or removes a package the project builds itself', () => {
    const target: SfdxProject = {
      packageDirectories: [
        { path: 'lib', package: 'lib', dependencies: [] },
        { path: 'app', package: 'my-app', dependencies: [{ package: 'lib', versionNumber: '3.0.0.LATEST' }] },
      ],
      packageAliases: { lib: id('0Ho', 'L') },
    };
    const result = plan(target, source(), { addMissing: true, removeExtra: true, packages: ['my-app'] });
    expect(dependenciesIn(result, 1)).toEqual([
      { package: 'lib', versionNumber: '3.0.0.LATEST' },
      { package: 'core', versionNumber: '1.8.0.LATEST' },
    ]);
    expect(result.rows.map((row) => row.status)).toEqual(['Own package', 'Added']);
    expect(dependenciesIn(result, 0)).toEqual([]);
  });

  it.each(['lib', id('0Ho', 'L')])('leaves a package ignored as %s alone', (ignored) => {
    const ignore = { plugins: { simply: { dependencies: { ignore: [ignored] } } } };
    const target = project(
      [{ package: 'lib@1.0.0-1' }],
      { 'lib@1.0.0-1': id('04t', 'L1'), lib: id('0Ho', 'L') },
      ignore,
    );
    const result = plan(target, source());
    expect(result.project).toBeUndefined();
    expect(result.rows[0].status).toBe('Ignored');
  });

  it('keeps an old alias that an unselected directory still uses', () => {
    const target: SfdxProject = {
      packageDirectories: ['one', 'two'].map((name) => ({
        path: name,
        package: name,
        dependencies: [{ package: 'lib@1.0.0-1' }],
      })),
      packageAliases: { 'lib@1.0.0-1': id('04t', 'L1') },
    };
    const only = plan(target, source(), { packages: ['one'] });
    expect(only.project?.packageAliases).toHaveProperty(['lib@1.0.0-1']);
    expect(dependenciesIn(only, 1)).toEqual([{ package: 'lib@1.0.0-1' }]);
    expect(plan(target, source()).project?.packageAliases).not.toHaveProperty(['lib@1.0.0-1']);
  });

  it('needs to know where to add when several directories name a package', () => {
    const target: SfdxProject = {
      packageDirectories: [
        { path: 'one', package: 'one' },
        { path: 'two', package: 'two' },
      ],
    };
    expect(() => plan(target, source(), { addMissing: true })).toThrow(/one, two/);
  });

  it('names the packages there are when a directory is not found', () => {
    expect(() => plan(project([]), source(), { packages: ['nope'] })).toThrow(/"nope".*my-app/);
    expect(() => plan(project([]), source(), { sourcePackage: 'nope' })).toThrow(/"nope".*release/);
  });

  describe('conflicts', () => {
    const twoVersions = (): SfdxProject => {
      const from = source();
      from.packageDirectories.push({ path: 'b', package: 'second', dependencies: [{ package: 'lib@3.0.0-1' }] });
      from.packageAliases!['lib@3.0.0-1'] = id('04t', 'L3');
      return from;
    };
    const target = (): SfdxProject => project([{ package: 'lib@1.0.0-1' }], { 'lib@1.0.0-1': id('04t', 'L1') });

    it('stops when the source uses a package at two versions, unless one package is chosen', () => {
      expect(() => plan(target(), twoVersions())).toThrow(/2\.0\.0-1 \(release\), 3\.0\.0-1 \(second\)/);
      expect(dependenciesIn(plan(target(), twoVersions(), { sourcePackage: 'second' }))).toEqual([
        { package: 'lib@3.0.0-1' },
      ]);
    });

    it('does not stop for a package it would not change', () => {
      const other = project([{ package: 'core', versionNumber: '1.0.0.LATEST' }], { core: id('0Ho', 'C') });
      expect(plan(other, twoVersions()).rows[1]).toMatchObject({
        to: '2.0.0-1, 3.0.0-1',
        status: 'Not in this project',
      });
    });

    it('with upgradeOnly, stops for two versions only when one of them is an upgrade', () => {
      const newer = project([{ package: 'lib@4.0.0-1' }], { 'lib@4.0.0-1': id('04t', 'L4') });
      expect(plan(newer, twoVersions(), { upgradeOnly: true }).rows[0].status).toBe('Not an upgrade');
      expect(() => plan(target(), twoVersions(), { upgradeOnly: true })).toThrow(/more than one version/);
    });

    it('stops when an alias it needs already means something else', () => {
      const clash = target();
      clash.packageAliases!['lib@2.0.0-1'] = id('04t', 'DIFFERENT');
      expect(() => plan(clash, source())).toThrow(/alias "lib@2\.0\.0-1"/);
    });

    it('repoints an alias when every entry using it is moving', () => {
      const at = (suffix: string): SfdxProject => project([{ package: 'lib' }], { lib: id('04t', suffix) });
      expect(plan(at('L1'), at('L2')).project?.packageAliases).toEqual({ lib: id('04t', 'L2') });
    });

    it('stops when the source never defined the alias it uses', () => {
      const from = source();
      delete from.packageAliases!['lib@2.0.0-1'];
      expect(() => plan(target(), from)).toThrow(/no packageAliases entry for "lib@2\.0\.0-1"/);
    });
  });
});

it.each([
  ['https://github.com/acme/app.git', true],
  ['git@gitlab.acme.com:group/sub/app.git', true],
  ['ext::sh -c id', true],
  ['../app', false],
  ['C:\\projects\\app', false],
])('isGitUrl(%s) is %s', (value, expected) => {
  expect(isGitUrl(value)).toBe(expected);
});

// These run real git against a throwaway repository, served over file://.
describe('syncPackageDependencies', () => {
  let tmp: string;
  let app: string;
  let repo: string;
  const temporaryFolders = (): string[] =>
    fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('simply-sync-'));

  const git = (...args: string[]): string =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd: repo,
      encoding: 'utf-8',
    }).trim();

  /** Commits a source project whose `lib` is at `version`. */
  const commit = (version: string, folder = '.'): string => {
    const from = project([{ package: `lib@${version}` }], {
      [`lib@${version}`]: id('04t', version.replace(/\W/g, '')),
    });
    fs.mkdirSync(path.join(repo, folder), { recursive: true });
    fs.writeFileSync(path.join(repo, folder, 'sfdx-project.json'), JSON.stringify(from));
    git('add', '.');
    git('commit', '--quiet', '-m', version);
    return git('rev-parse', 'HEAD');
  };
  const appFile = (): string => fs.readFileSync(path.join(app, 'sfdx-project.json'), 'utf8');

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'simply-dependencies-')));
    app = path.join(tmp, 'app');
    repo = path.join(tmp, 'repo');
    fs.mkdirSync(app);
    fs.mkdirSync(repo);
    const target = project([{ package: 'lib@1.0.0-1' }], { 'lib@1.0.0-1': id('04t', 'L1') });
    // Tabs, CRLF, and no trailing newline: all three have to survive the rewrite.
    const text = JSON.stringify(target, null, '\t').replaceAll('\n', '\r\n');
    fs.writeFileSync(path.join(app, 'sfdx-project.json'), text);
    git('init', '--quiet', '--initial-branch', 'main');
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  });

  it('reads a local folder and keeps the file style', async () => {
    commit('2.0.0-1');
    const result = await syncPackageDependencies({ projectDir: app, source: repo });
    expect(result).toMatchObject({ written: true, commit: undefined });
    expect(appFile()).toContain('\r\n\t\t\t\t{\r\n\t\t\t\t\t"package": "lib@2.0.0-1"');
    expect(appFile().endsWith('}')).toBe(true);
  });

  it('writes nothing on a dry run', async () => {
    commit('2.0.0-1');
    const before = appFile();
    const result = await syncPackageDependencies({ projectDir: app, source: repo, dryRun: true });
    expect(result.written).toBe(false);
    expect(result.rows[0].status).toBe('Would update');
    expect(appFile()).toBe(before);
  });

  it('reads the default branch, a branch, a tag, and a full SHA from a repository, and cleans up', async () => {
    const url = `file://${repo.replaceAll('\\', '/').replace(/^(?!\/)/, '/')}`;
    const first = commit('2.0.0-1');
    git('tag', 'v2');
    git('switch', '--quiet', '-c', 'next');
    commit('4.0.0-1');
    git('switch', '--quiet', 'main');
    const latest = commit('3.0.0-1');
    const before = temporaryFolders();

    const read = async (sourceRef?: string): Promise<Array<string | undefined>> => {
      const result = await syncPackageDependencies({ projectDir: app, source: url, sourceRef, dryRun: true });
      return [result.rows[0].to, result.commit];
    };
    expect(await read()).toEqual(['3.0.0-1', latest]);
    expect((await read('next'))[0]).toBe('4.0.0-1');
    expect(await read('v2')).toEqual(['2.0.0-1', first]);
    expect(await read(first)).toEqual(['2.0.0-1', first]);
    await expect(read('nope')).rejects.toMatchObject({ name: 'SourceFetchError' });
    await expect(read(first.slice(0, 8))).rejects.toThrow(/all 40 characters/);
    expect(temporaryFolders()).toEqual(before);
  });

  it('reads from a folder inside the source, and says so when it has no project', async () => {
    commit('2.0.0-1', 'packages/one');
    const url = `file://${repo.replaceAll('\\', '/').replace(/^(?!\/)/, '/')}`;
    for (const from of [repo, url]) {
      // eslint-disable-next-line no-await-in-loop -- one repository, read twice
      const result = await syncPackageDependencies({
        projectDir: app,
        source: from,
        sourcePath: 'packages/one',
        dryRun: true,
      });
      expect(result.rows[0].to).toBe('2.0.0-1');
      // eslint-disable-next-line no-await-in-loop
      await expect(syncPackageDependencies({ projectDir: app, source: from })).rejects.toMatchObject({
        name: 'InvalidSourceProjectError',
      });
    }
  });

  it.each([
    [{ source: 'https://user:secret@github.com/acme/app.git' }, 'CredentialsInUrlError'],
    [{ source: '../app', sourceRef: 'main' }, 'InvalidSourceRefError'],
    [{ source: 'https://github.com/acme/app.git', sourceRef: '--upload-pack=x' }, 'InvalidSourceRefError'],
    [{ source: '../app', sourcePath: '../..' }, 'InvalidSourcePathError'],
    [{ source: 'ext::sh -c id' }, 'SourceFetchError'],
  ])('refuses %o', async (options, name) => {
    const error = await syncPackageDependencies({ projectDir: app, ...options }).catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ name });
    expect((error as Error).message).not.toContain('secret');
  });
});
