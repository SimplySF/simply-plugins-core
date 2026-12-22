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
import type { GitRunner } from '@simplysf/simply-core';

/**
 * Real git without the shared runner's protocol lockdown, so these tests can fetch a local bare
 * remote. Production callers leave `git` unset and get the lockdown.
 */
export const realGitRunner: GitRunner = (args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd: options?.cwd,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...options?.env },
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || `git ${args[0] ?? ''} failed (exit ${String(error.code ?? 'unknown')}).`));
          return;
        }
        resolve(options?.trim === false ? stdout : stdout.trim());
      },
    );
  });
