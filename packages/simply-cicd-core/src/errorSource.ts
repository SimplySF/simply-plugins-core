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

import path from 'node:path';
import { logger } from './logger.js';

/**
 * Where each error came from, for the errors whose source was recorded. Kept beside the errors
 * rather than on them, so it never shows up when one is printed or serialized.
 */
const recordedSources = new WeakMap<object, string>();

/** Programs whose own name means less to a reader than what they are. */
const PROGRAM_LABELS: Record<string, string> = { sf: 'the Salesforce CLI', node: 'a Node.js script' };

/** Errors that mean our own code is wrong, or that something it parsed is; never another tool's. */
const OWN_ERROR_TYPES = [TypeError, ReferenceError, RangeError, SyntaxError];

/** A file or program that isn't there or can't be used. No tool ran, so no tool reported it. */
const LOCAL_FILE_ERROR_CODES = new Set(['ENOENT', 'EACCES', 'EISDIR', 'ENOTDIR', 'ENOSPC', 'EPERM']);

/** The errors `@simplysf/simply-gitlab-core` throws for a response (or none) from GitLab. */
const GITLAB_ERROR_NAMES = new Set(['AuthError', 'NetworkError', 'HttpError']);

type ErrorDetails = {
  cause?: unknown;
  code?: unknown;
  command?: unknown;
  errorCode?: unknown;
  exitCode?: unknown;
  shortMessage?: unknown;
  stderr?: unknown;
};

/** `fetch` reports a connection that never got a response as a `TypeError` with this message. */
function isFetchFailure(error: Error): boolean {
  return error instanceof TypeError && error.message === 'fetch failed';
}

/** A program's name, without its folder or Windows extension. */
function programName(program: string): string {
  return path.basename(program.replaceAll('\\', '/')).replace(/\.(?:exe|cmd)$/i, '');
}

/** The name of the program an `execa` error ran. Only its name: the arguments can hold a token. */
function commandProgram(command: string): string {
  return programName(command.trim().split(/\s+/)[0]);
}

/**
 * Whether an `execa` error means Windows couldn't find the program. `execa` runs it through
 * `cmd.exe` there, which exits with an ordinary code and this message instead of `ENOENT`. The name
 * has to match, since a program that did run, such as `npm`, can print the same about another one.
 */
function isMissingWindowsProgram({ command, stderr }: ErrorDetails): boolean {
  if (typeof command !== 'string' || typeof stderr !== 'string') {
    return false;
  }
  const end = stderr.indexOf(' is not recognized as an internal or external command');
  return end !== -1 && programName(stderr.slice(0, end).replace(/['"]/g, '').trim()) === commandProgram(command);
}

function isOwnError(error: Error & ErrorDetails): boolean {
  return (
    isMissingWindowsProgram(error) ||
    (OWN_ERROR_TYPES.some((type) => error instanceof type) && !isFetchFailure(error)) ||
    (typeof error.code === 'string' && LOCAL_FILE_ERROR_CODES.has(error.code))
  );
}

/** How to name the program an `execa` error ran. */
function programLabel(command: string): string {
  const program = commandProgram(command);
  return PROGRAM_LABELS[program] ?? program;
}

/** Recognizes an error by its shape, for the many call sites that don't record a source. */
function recognizeSource(error: Error & ErrorDetails): string | undefined {
  if (isOwnError(error)) {
    return undefined;
  }
  if (typeof error.command === 'string' && typeof error.shortMessage === 'string') {
    return programLabel(error.command);
  }
  // The error `@simplysf/simply-core`'s git runner throws. By name, as a second copy of that package may be installed.
  if (error.name === 'GitError') {
    return 'git';
  }
  // How jsforce reports every error response: queries, DML, metadata, tooling and bulk calls alike.
  if (typeof error.errorCode === 'string') {
    return 'the Salesforce API';
  }
  if (GITLAB_ERROR_NAMES.has(error.name) && typeof error.exitCode === 'number') {
    return 'the GitLab API';
  }
  if (error.message.startsWith('GitHub API error:')) {
    return 'the GitHub API';
  }
  return isFetchFailure(error) ? 'the network request' : undefined;
}

/**
 * Records that `error` was reported by `source`, for an error this package builds from another
 * tool's result. The first source recorded for an error is kept.
 *
 * @param error - The error to record a source for.
 * @param source - The tool, as it reads after "reported by", e.g. `the Salesforce deployment`.
 * @returns `error` itself, so it can be thrown in the same expression.
 */
export function setErrorSource<T extends Error>(error: T, source: string): T {
  if (!recordedSources.has(error)) {
    recordedSources.set(error, source);
  }
  return error;
}

/**
 * Runs a call into another tool. If it throws, records `source` as where the error came from and
 * rethrows the same error, unless the error is one of our own: a bug in the code around the call, a
 * missing local file, or one of `ownErrors`.
 *
 * @param source - The tool, as it reads after "reported by", e.g. `Salesforce packaging`.
 * @param action - The call.
 * @param options - `ownErrors`: names of errors `action` throws for its own checks, before it
 * reaches the tool. `isOwnError`: recognizes any other error that isn't the tool's.
 */
export async function withErrorSource<T>(
  source: string,
  action: () => Promise<T>,
  options: { ownErrors?: readonly string[]; isOwnError?: (error: Error) => boolean } = {},
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (
      error instanceof Error &&
      !isOwnError(error) &&
      !options.ownErrors?.includes(error.name) &&
      !options.isOwnError?.(error)
    ) {
      setErrorSource(error, source);
    }
    throw error;
  }
}

/**
 * The tool an error came from: the source recorded for it, else one recognized from its shape (a
 * failed program, or a Salesforce, GitLab or GitHub API error), else its `cause`'s.
 *
 * @returns `undefined` when the source isn't known, which includes this package's own errors.
 */
export function getErrorSource(error: unknown): string | undefined {
  const seen = new Set<unknown>();
  let current = error;
  while (current instanceof Error && !seen.has(current)) {
    seen.add(current);
    const source = recordedSources.get(current) ?? recognizeSource(current);
    if (source) {
      return source;
    }
    current = current.cause;
  }
  return undefined;
}

/**
 * The line to print before an error that another tool reported.
 *
 * @returns `undefined` when {@link getErrorSource} doesn't know the source, so there's nothing to say.
 */
export function describeErrorSource(error: unknown): string | undefined {
  const source = getErrorSource(error);
  return source
    ? `This is probably not a problem with Simply CI/CD. The error below was reported by ${source}.`
    : undefined;
}

/** Logs {@link describeErrorSource}'s line, if there is one. Call it right before logging the error. */
export function logErrorSource(error: unknown): void {
  const description = describeErrorSource(error);
  if (description) {
    logger.error(description);
  }
}
