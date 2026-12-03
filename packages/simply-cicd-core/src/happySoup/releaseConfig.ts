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
import { z } from 'zod';

/** Where a happy-soup repository's release settings live, relative to a directory being searched. */
export const RELEASE_CONFIG_FILENAMES = [path.join('config', 'release.json'), 'release.json'] as const;

export const DEFAULT_PRODUCTION_BRANCH = 'environment/production';
export const DEFAULT_DEPLOYMENT_STEPS_TEMPLATE = 'xdocs/deployment-steps-template.md';
export const DEFAULT_DEPLOYMENT_CONFIGS_TEMPLATE = 'xdocs/deployment-configs-template.json';

/** An application a staging branch can be for. */
export type ReleaseApplication = {
  name: string;
  /** Shown in prompts instead of `name`. */
  label?: string;
  /** Shown beside the application in prompts. */
  description?: string;
};

/** A team, and the applications it stages branches for. */
export type ReleaseTeam = {
  name: string;
  label?: string;
  applications: ReleaseApplication[];
};

/**
 * One `branchSync` rule: pushes to `source` are merged into each of `targets`, in order. See
 * docs/design/0072-happy-soup-branch-sync.md.
 */
export type BranchSyncRule = {
  source: string;
  targets: string[];
};

/** `config/release.json`, with defaults applied and every accepted shape normalized. */
export type HappySoupReleaseConfig = {
  teams: ReleaseTeam[];
  /** Offered when the chosen team declares no applications of its own. */
  applications: ReleaseApplication[];
  productionBranch: string;
  deploymentStepsTemplate: string;
  deploymentConfigsTemplate: string;
  /** Each rule's `source` defaults to `productionBranch`. */
  branchSync: BranchSyncRule[];
};

const applicationObjectSchema = z.looseObject({
  name: z.string().min(1),
  label: z.string().optional(),
  description: z.string().optional(),
});

/** `"core"`, `{ "name": "core", ... }`, or `{ "core": { "label": ... } }`. */
const applicationsSchema = z
  .union([
    z.array(z.union([z.string().min(1), applicationObjectSchema])),
    z.record(z.string(), z.looseObject({ label: z.string().optional(), description: z.string().optional() })),
  ])
  .transform((value): ReleaseApplication[] =>
    Array.isArray(value)
      ? value.map((entry) => (typeof entry === 'string' ? { name: entry } : toApplication(entry)))
      : Object.entries(value).map(([name, entry]) => toApplication({ ...entry, name })),
  );

const teamObjectSchema = z.looseObject({
  name: z.string().min(1),
  label: z.string().optional(),
  applications: applicationsSchema.optional(),
});

/**
 * `"platform"`, `{ "name": "platform", "applications": [...] }`, `{ "platform": { "applications": [...] } }`,
 * or `{ "platform": ["core", "portal"] }`.
 */
const teamsSchema = z
  .union([
    z.array(z.union([z.string().min(1), teamObjectSchema])),
    z.record(
      z.string(),
      // The team object is tried first, as the original script did: its fields are all optional, so
      // an object value is always a team, and only an array value is a bare list of applications.
      z.union([
        z.looseObject({ label: z.string().optional(), applications: applicationsSchema.optional() }),
        z.array(z.union([z.string().min(1), applicationObjectSchema])),
      ]),
    ),
  ])
  .transform((value): ReleaseTeam[] => {
    if (Array.isArray(value)) {
      return value.map((entry) =>
        typeof entry === 'string'
          ? { name: entry, applications: [] }
          : { name: entry.name, label: entry.label, applications: entry.applications ?? [] },
      );
    }
    return Object.entries(value).map(([name, entry]) =>
      Array.isArray(entry)
        ? {
            name,
            applications: entry.map((app) => (typeof app === 'string' ? { name: app } : toApplication(app))),
          }
        : { name, label: entry.label, applications: entry.applications ?? [] },
    );
  });

const releaseConfigSchema = z.looseObject({
  $schema: z.string().optional(),
  teams: teamsSchema.optional(),
  applications: applicationsSchema.optional(),
  productionBranch: z.string().min(1).optional(),
  deploymentStepsTemplate: z.string().min(1).optional(),
  deploymentConfigsTemplate: z.string().min(1).optional(),
  branchSync: z
    .array(
      z.looseObject({
        source: z.string().min(1).optional(),
        targets: z.array(z.string().min(1)).min(1),
      }),
    )
    .optional(),
});

/**
 * Checks the rules against each other: no target is its own source, no target appears in two
 * rules (each target has one sync branch), and no rules form a cycle (each sync would trigger the
 * other).
 *
 * @returns One message per problem, empty when the rules are sound.
 */
function branchSyncProblems(rules: BranchSyncRule[]): string[] {
  const problems: string[] = [];
  const ruleOf = new Map<string, number>();
  rules.forEach((rule, index) => {
    for (const target of rule.targets) {
      if (target === rule.source) {
        problems.push(`branchSync.${index}.targets: ${target} is the rule's own source.`);
        continue;
      }
      const earlier = ruleOf.get(target);
      if (earlier === undefined) {
        ruleOf.set(target, index);
      } else {
        problems.push(
          `branchSync.${index}.targets: ${target} is already a target of branchSync.${earlier}; each branch can follow only one source.`,
        );
      }
    }
  });

  // Each target has one source, so walking up from any branch either ends or comes back round.
  const sourceOf = new Map<string, string>();
  for (const rule of rules) {
    for (const target of rule.targets) {
      if (target !== rule.source && !sourceOf.has(target)) {
        sourceOf.set(target, rule.source);
      }
    }
  }
  const reported = new Set<string>();
  for (const start of sourceOf.keys()) {
    // From a target up through its sources.
    const chain = [start];
    let current = sourceOf.get(start);
    while (current !== undefined && !chain.includes(current)) {
      chain.push(current);
      current = sourceOf.get(current);
    }
    if (current === start) {
      const key = [...chain].sort().join(',');
      if (!reported.has(key)) {
        reported.add(key);
        // Read in the direction the syncs run, back to where it started.
        const cycle = [...chain].reverse();
        cycle.push(cycle[0]);
        problems.push(`branchSync: ${cycle.join(' → ')} is a cycle; each sync would trigger the next.`);
      }
    }
  }
  return problems;
}

function toApplication(entry: { name: string; label?: string; description?: string }): ReleaseApplication {
  return {
    name: entry.name,
    ...(entry.label === undefined ? {} : { label: entry.label }),
    ...(entry.description === undefined ? {} : { description: entry.description }),
  };
}

/**
 * Finds the release configuration: `explicitPath` if given, else `config/release.json` or
 * `release.json` in `cwd` or a parent, stopping at `stopAt` (usually the repository root).
 *
 * @returns The absolute path, or `undefined` when no file exists.
 * @throws {Error} If `explicitPath` doesn't exist.
 */
export function findReleaseConfigFile(cwd: string, explicitPath?: string, stopAt?: string): string | undefined {
  if (explicitPath) {
    const resolved = path.resolve(cwd, explicitPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Release configuration file not found: ${resolved}`);
    }
    return resolved;
  }

  const boundary = stopAt ? path.resolve(stopAt) : undefined;
  let current = path.resolve(cwd);
  for (;;) {
    for (const filename of RELEASE_CONFIG_FILENAMES) {
      const candidate = path.join(current, filename);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    const parent = path.dirname(current);
    if (current === boundary || parent === current) {
      return undefined;
    }
    current = parent;
  }
}

/**
 * Validates and normalizes a parsed release configuration, applying defaults.
 *
 * @param raw - The parsed JSON.
 * @param source - The file it came from, named in errors.
 * @throws {Error} Naming every invalid field.
 */
export function parseReleaseConfig(raw: unknown, source = 'release configuration'): HappySoupReleaseConfig {
  const parsed = releaseConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`${source} is invalid:\n${issues}`);
  }
  const config = parsed.data;
  const productionBranch = config.productionBranch ?? DEFAULT_PRODUCTION_BRANCH;
  const branchSync = (config.branchSync ?? []).map((rule) => ({
    source: rule.source ?? productionBranch,
    targets: rule.targets,
  }));
  const problems = branchSyncProblems(branchSync);
  if (problems.length > 0) {
    throw new Error(`${source} is invalid:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
  }
  return {
    teams: config.teams ?? [],
    applications: config.applications ?? [],
    productionBranch,
    deploymentStepsTemplate: config.deploymentStepsTemplate ?? DEFAULT_DEPLOYMENT_STEPS_TEMPLATE,
    deploymentConfigsTemplate: config.deploymentConfigsTemplate ?? DEFAULT_DEPLOYMENT_CONFIGS_TEMPLATE,
    branchSync,
  };
}

export type LoadReleaseConfigOptions = {
  /** Where to start searching. Defaults to `process.cwd()`. */
  cwd?: string;
  /** An explicit file, usually `--config`. */
  configPath?: string;
  /** Don't search above this directory, usually the repository root. */
  stopAt?: string;
};

/**
 * Loads `config/release.json` (see {@link findReleaseConfigFile}). With no file, every field takes
 * its default.
 *
 * @returns The configuration, and the path it was read from, if any.
 * @throws {Error} If the file can't be read, isn't JSON, or is invalid.
 */
export function loadReleaseConfig(options: LoadReleaseConfigOptions = {}): {
  config: HappySoupReleaseConfig;
  path?: string;
} {
  const filePath = findReleaseConfigFile(options.cwd ?? process.cwd(), options.configPath, options.stopAt);
  if (!filePath) {
    return { config: parseReleaseConfig({}) };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
  } catch (error) {
    throw new Error(`${filePath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  return { config: parseReleaseConfig(raw, filePath), path: filePath };
}

/**
 * @returns The configured team whose name matches `name`, ignoring case.
 */
export function findReleaseTeam(config: HappySoupReleaseConfig, name: string): ReleaseTeam | undefined {
  const lower = name.toLowerCase();
  return config.teams.find((team) => team.name.toLowerCase() === lower);
}

/**
 * @returns The applications to offer for `team`: its own, or the top-level list when it declares none.
 */
export function applicationsForTeam(config: HappySoupReleaseConfig, team?: ReleaseTeam): ReleaseApplication[] {
  return team && team.applications.length > 0 ? team.applications : config.applications;
}
