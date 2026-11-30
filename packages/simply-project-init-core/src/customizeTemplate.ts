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

/** Moves a file or directory, relative to the project root. */
export type TemplateRename = { from: string; to: string };

/** Replaces every literal occurrence of `search` in one file. No regular expressions. */
export type TemplateReplacement = { path: string; search: string; replace: string };

/** Rewrites one file's content however the caller likes, e.g. cutting a README down. */
export type TemplateTransform = { path: string; transform: (content: string) => string };

/**
 * A template's customization, supplied by the consuming command: this package knows no template's
 * placeholder names. Renames run first, so replacements and transforms name the renamed paths.
 */
export type TemplateCustomization = {
  renames?: TemplateRename[];
  replacements?: TemplateReplacement[];
  transforms?: TemplateTransform[];
};

export type SkippedCustomization = {
  kind: 'rename' | 'replacement' | 'transform';
  path: string;
  reason: 'missing' | 'destination exists' | 'not found in file' | 'unchanged';
};

/** What was done, and what wasn't, so a template that has drifted from its rules shows up. */
export type CustomizationResult = {
  renamed: TemplateRename[];
  replaced: Array<{ path: string; search: string; occurrences: number }>;
  transformed: string[];
  skipped: SkippedCustomization[];
};

/**
 * Resolves a rule's path inside `root`, refusing one that is absolute or climbs out of it: the rules
 * come from a command's configuration, and none of them should be able to write outside the project.
 */
function inside(root: string, relative: string): string {
  if (path.isAbsolute(relative)) {
    throw new Error(`Template customization paths must be relative to the project, got "${relative}".`);
  }
  const resolved = path.resolve(root, relative);
  const fromRoot = path.relative(root, resolved);
  if (fromRoot === '' || fromRoot.startsWith('..') || path.isAbsolute(fromRoot)) {
    throw new Error(`Template customization path "${relative}" is outside the project.`);
  }
  return resolved;
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

/** Every path a set of rules names is checked before anything is touched, so a bad rule changes nothing. */
function validate(root: string, rules: TemplateCustomization): void {
  for (const rename of rules.renames ?? []) {
    inside(root, rename.from);
    inside(root, rename.to);
  }
  for (const replacement of rules.replacements ?? []) {
    inside(root, replacement.path);
    if (replacement.search === '') {
      throw new Error(`A template replacement for "${replacement.path}" has an empty search string.`);
    }
  }
  for (const transform of rules.transforms ?? []) inside(root, transform.path);
}

/**
 * Applies a template's customization to a project directory: renames, then literal replacements,
 * then transforms. A rule whose file is missing is skipped and reported rather than failing, because
 * templates drift and the report is how that gets noticed. Files keep their line endings, since only
 * the searched text is replaced.
 *
 * @param projectDir - The project root every rule's path is relative to.
 */
export async function customizeTemplate(
  projectDir: string,
  rules: TemplateCustomization,
): Promise<CustomizationResult> {
  const root = path.resolve(projectDir);
  validate(root, rules);
  const result: CustomizationResult = { renamed: [], replaced: [], transformed: [], skipped: [] };

  /* Rules run one at a time, in order: a later rule can name what an earlier one renamed. */
  /* eslint-disable no-await-in-loop */
  for (const rename of rules.renames ?? []) {
    const from = inside(root, rename.from);
    const to = inside(root, rename.to);
    if (!(await exists(from))) {
      result.skipped.push({ kind: 'rename', path: rename.from, reason: 'missing' });
    } else if (from === to) {
      result.skipped.push({ kind: 'rename', path: rename.from, reason: 'unchanged' });
    } else if (await exists(to)) {
      // Never overwrite: the destination may be the project's own content.
      result.skipped.push({ kind: 'rename', path: rename.to, reason: 'destination exists' });
    } else {
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.rename(from, to);
      result.renamed.push(rename);
    }
  }

  for (const replacement of rules.replacements ?? []) {
    const file = inside(root, replacement.path);
    if (!(await exists(file))) {
      result.skipped.push({ kind: 'replacement', path: replacement.path, reason: 'missing' });
      continue;
    }
    const content = await fs.readFile(file, 'utf8');
    const parts = content.split(replacement.search);
    if (parts.length === 1) {
      result.skipped.push({ kind: 'replacement', path: replacement.path, reason: 'not found in file' });
      continue;
    }
    await fs.writeFile(file, parts.join(replacement.replace), 'utf8');
    result.replaced.push({ path: replacement.path, search: replacement.search, occurrences: parts.length - 1 });
  }

  for (const transform of rules.transforms ?? []) {
    const file = inside(root, transform.path);
    if (!(await exists(file))) {
      result.skipped.push({ kind: 'transform', path: transform.path, reason: 'missing' });
      continue;
    }
    const content = await fs.readFile(file, 'utf8');
    const next = transform.transform(content);
    if (next === content) {
      result.skipped.push({ kind: 'transform', path: transform.path, reason: 'unchanged' });
      continue;
    }
    await fs.writeFile(file, next, 'utf8');
    result.transformed.push(transform.path);
  }
  /* eslint-enable no-await-in-loop */

  return result;
}
