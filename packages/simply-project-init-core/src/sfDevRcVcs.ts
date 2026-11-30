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
import { SFDEVRC_FILENAME, type VcsProviderKind } from '@simplysf/simply-core';

/** The `vcs` block of `.sfdevrc.json` (docs/design/0059), as a new project should record it. */
export type SfDevRcVcs = {
  provider: VcsProviderKind;
  /** Omitted for the platform's own SaaS host (gitlab.com, github.com), which is the provider's default. */
  host?: string;
  /** How the platform addresses the project: GitLab's numeric id, GitHub's `owner/repo`. */
  projectId: string;
};

export type WriteSfDevRcVcsResult = {
  path: string;
  /** True when there was no `.sfdevrc.json` and one was created. */
  created: boolean;
  /** True when a legacy `gitlabProjectId` was removed in favor of `vcs`. */
  removedLegacyProjectId: boolean;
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
 * Records the project's VCS identity in `.sfdevrc.json`'s `vcs` block, creating the file if there
 * isn't one and keeping every other key, the indentation, and the line endings of one that exists.
 *
 * A template's legacy `gitlabProjectId` is removed: `vcs` already wins over it, and leaving it would
 * make every command in the new project print a deprecation warning about a field nobody chose.
 */
export async function writeSfDevRcVcs(projectDir: string, vcs: SfDevRcVcs): Promise<WriteSfDevRcVcsResult> {
  const file = path.join(projectDir, SFDEVRC_FILENAME);
  let original: string | undefined;
  try {
    original = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  let json: Record<string, unknown> = {};
  if (original !== undefined && original.trim() !== '') {
    const parsed: unknown = JSON.parse(original);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error(`${file} is not a JSON object, so the project's VCS settings were not written to it.`);
    }
    json = parsed as Record<string, unknown>;
  }

  const removedLegacyProjectId = 'gitlabProjectId' in json;
  delete json.gitlabProjectId;
  const existing = typeof json.vcs === 'object' && json.vcs !== null ? (json.vcs as Record<string, unknown>) : {};
  const next: Record<string, unknown> = { ...existing, provider: vcs.provider, projectId: vcs.projectId };
  if (vcs.host === undefined) delete next.host;
  else next.host = vcs.host;
  json.vcs = next;

  const text = original ?? '';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const serialized = JSON.stringify(json, null, detectIndentation(text)).replaceAll('\n', eol);
  await fs.writeFile(file, `${serialized}${eol}`, 'utf8');

  return { path: file, created: original === undefined, removedLegacyProjectId };
}
