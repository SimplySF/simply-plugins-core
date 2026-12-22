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
import process from 'node:process';

/**
 * Runs `git` with `args`, never through a shell. `env` is added to the process environment; it is
 * how a caller passes a credential, because arguments show up in process listings and in an error
 * that repeats the command line.
 */
export type GitRunner = (
  args: string[],
  options?: { cwd?: string; env?: Record<string, string>; trim?: boolean },
) => Promise<string>;

export type GitResult = {
  stdout: string;
  stderr: string;
  exitCode: number;
};

/** Turns off transports a hostile URL could use to run a command, then allows https and ssh. */
const GIT_SAFETY_ARGS = [
  '-c',
  'protocol.allow=never',
  '-c',
  'protocol.https.allow=always',
  '-c',
  'protocol.ssh.allow=always',
];

const MAX_BUFFER = 16 * 1024 * 1024;

/**
 * Runs `git` and resolves with both streams and the exit code, including a non-zero exit. A failure
 * to start git rejects. The rejection is git's stderr when there is any, otherwise `git failed to
 * start`: never `Command failed:`, and never `args`.
 */
export function executeGit(
  args: string[],
  options?: { cwd?: string; env?: Record<string, string> },
): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...GIT_SAFETY_ARGS, ...args],
      {
        cwd: options?.cwd,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...options?.env },
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER,
      },
      (error, stdout, stderr) => {
        const out = stdout ?? '';
        const err = stderr ?? '';
        const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
        if (!error) {
          resolve({ stdout: out, stderr: err, exitCode: 0 });
          return;
        }
        if (typeof code === 'number') {
          resolve({ stdout: out, stderr: err, exitCode: code });
          return;
        }
        reject(new Error(err.trim() || 'git failed to start'));
      },
    );
  });
}

/**
 * The default {@link GitRunner}: `git` on `PATH`, without a shell. `trim` defaults to true.
 * `GIT_TERMINAL_PROMPT=0` makes a missing or refused credential fail at once rather than wait for
 * input nobody can see. A non-zero exit rejects with git's own stderr, never with the command line.
 */
export const defaultGitRunner: GitRunner = async (args, options) => {
  const { stdout, stderr, exitCode } = await executeGit(args, options);
  if (exitCode !== 0) {
    throw new Error(stderr.trim() || `git ${args[0] ?? ''} failed (exit ${exitCode}).`);
  }
  return options?.trim === false ? stdout : stdout.trim();
};
