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

import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * How git sees a source file: `tracked` (committed or staged), `untracked`, `ignored` (matched by a
 * `.gitignore` and not tracked), or `unknown` when the file isn't in a git work tree or `git` couldn't
 * be run.
 */
export type GitFileStatus = 'tracked' | 'untracked' | 'ignored' | 'unknown';

/** Lists `directory`'s untracked files (with `--ignored`, its ignored ones) as absolute paths. */
async function listOthers(directory: string, ignored: boolean): Promise<Set<string>> {
  const args = ['ls-files', '--others', '--exclude-standard', '-z', ...(ignored ? ['--ignored'] : []), '--', '.'];
  // Run from inside the directory so git finds its repository however `directory` relates to the current one.
  const { stdout } = await execFileAsync('git', args, { cwd: directory, maxBuffer: 64 * 1024 * 1024 });
  return new Set(
    stdout
      .split('\0')
      .filter(Boolean)
      .map((file) => path.resolve(directory, file)),
  );
}

/**
 * Looks up the git status of every file under `directory` with two `git ls-files` calls, run without a
 * shell. Never throws: anything that stops git answering makes every file `unknown`, so callers keep
 * working outside a git repository.
 *
 * @returns A lookup from a file path (absolute, or relative to the current directory) to its status.
 */
export async function getGitFileStatus(directory: string): Promise<(file: string) => GitFileStatus> {
  // allSettled, not all: wait for both processes to exit even when one fails, so neither outlives this call.
  const [untrackedResult, ignoredResult] = await Promise.allSettled([
    listOthers(directory, false),
    listOthers(directory, true),
  ]);
  if (untrackedResult.status === 'rejected' || ignoredResult.status === 'rejected') {
    return () => 'unknown';
  }
  const untracked = untrackedResult.value;
  const ignored = ignoredResult.value;
  return (file) => {
    const absolute = path.resolve(file);
    if (ignored.has(absolute)) return 'ignored';
    if (untracked.has(absolute)) return 'untracked';
    return 'tracked';
  };
}
