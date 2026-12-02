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

// Removing a component from an installed unlocked package has no API: only Setup → Installed
// Packages → View Components → Remove does it. This module replays that page over a `SetupSession`.
// See docs/design/0069-installed-package-component-remove.md for what the page looks like and why
// components are matched by record id rather than by the names the page shows.

import { SfError, type Connection } from '@salesforce/core';
import { isLoginPage, openSetupSession, type SetupResponse, type SetupSession } from '@simplysf/simply-core';

/** The `InstalledSubscriberPackage` record id prefix. */
const INSTALLED_PACKAGE_PREFIX = '0A3';
const SUBSCRIBER_PACKAGE_PREFIX = '033';
const RECORD_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
/** `listMetadata` takes at most three types per call. */
const LIST_METADATA_BATCH = 3;

/** The part of a `SetupSession` this module uses; a test can pass a fake. */
export type SetupPageClient = Pick<SetupSession, 'get'>;

/** One row of an installed package's components page. */
export type InstalledPackageComponent = {
  /** The component's 15-character record id. */
  id: string;
  /** The "Component Name" column. A label for fields and objects, not an API name. */
  label: string;
  /** The "Parent Object" column (an object's label), for components that belong to an object. */
  parentLabel?: string;
  /** The "Type" column, e.g. `Custom Field`. A UI label, not a Metadata API type name. */
  typeLabel: string;
  /** Whether the row has a Remove link. */
  removable: boolean;
};

/** An installed package, as resolved from what the caller passed. */
export type InstalledPackageInfo = {
  /** The `0A3` `InstalledSubscriberPackage` id. */
  id: string;
  /** The `033` subscriber package id. */
  subscriberPackageId: string;
  name: string;
};

export type InstalledPackageComponentsOptions = {
  /** A connection to the org the package is installed in. */
  connection: Connection;
  /** The package: its name, its `0A3` installed-package id, or its `033` subscriber package id. */
  package: string;
  /** An already-open Setup session to use. By default one is opened from `connection`. */
  session?: SetupPageClient;
};

export type ListInstalledPackageComponentsResult = {
  package: InstalledPackageInfo;
  components: InstalledPackageComponent[];
};

export type RemoveInstalledPackageComponentsOptions = InstalledPackageComponentsOptions & {
  /**
   * The components to remove. Each is `Type:FullName` with a Metadata API type, as in `package.xml`
   * (e.g. `CustomField:Account.Region__c`), or a 15- or 18-character record id.
   */
  components: string[];
  /** Resolve everything and report what would be removed, without removing anything. */
  dryRun?: boolean;
  /** Called after each component is handled. */
  onProgress?: (result: RemoveComponentResult, index: number, total: number) => void;
};

export type RemoveComponentStatus = 'removed' | 'would-remove' | 'not-in-package' | 'failed';

export type RemoveComponentResult = {
  /** The selector the caller passed. */
  selector: string;
  /** The component's 15-character record id. */
  id: string;
  /** The Metadata API type, when the selector named one. */
  type?: string;
  /** The Metadata API full name, when the selector named one. */
  fullName?: string;
  /** The component's row on the page, when it was on it. */
  component?: InstalledPackageComponent;
  status: RemoveComponentStatus;
  /** Why a `failed` removal failed. */
  error?: string;
};

export type RemoveInstalledPackageComponentsResult = {
  package: InstalledPackageInfo;
  results: RemoveComponentResult[];
};

/** A parsed components page row, with the Remove link's URL (relative, carrying its CSRF token). */
type ParsedRow = InstalledPackageComponent & { removePath?: string };

type InstalledSubscriberPackageRecord = {
  Id: string;
  SubscriberPackageId: string;
  SubscriberPackage?: { Name?: string; NamespacePrefix?: string | null } | null;
};

type FileProperties = { type: string; fullName: string; id?: string | null };

/** A selector resolved to the record id it names. */
type ResolvedSelector = { selector: string; id: string; type?: string; fullName?: string };

const to15 = (id: string): string => id.slice(0, 15);

/** The components page for an installed package; `rowsperlist` keeps every member on one page. */
export function installedPackageComponentsPath(installedPackageId: string): string {
  return `/${to15(installedPackageId)}?pkgComp=show&isdtp=p1&rowsperlist=5000`;
}

// ---- package resolution --------------------------------------------------------------------------

/**
 * Resolves a package name or id to the package installed in the org.
 *
 * @param connection - A connection to the subscriber org.
 * @param value - A package name, a `0A3` installed-package id, or a `033` subscriber package id.
 * @returns The installed package.
 * @throws {SfError} `InstalledPackageNotFoundError` when nothing matches,
 * `AmbiguousInstalledPackageError` when a name matches more than one package, and
 * `NamespacedPackageError` for a package with a namespace, whose components Setup can't remove.
 */
export async function resolveInstalledPackage(connection: Connection, value: string): Promise<InstalledPackageInfo> {
  const { records } = await connection.tooling.query<InstalledSubscriberPackageRecord>(
    'SELECT Id, SubscriberPackageId, SubscriberPackage.Name, SubscriberPackage.NamespacePrefix FROM InstalledSubscriberPackage',
  );
  const name = (record: InstalledSubscriberPackageRecord): string => record.SubscriberPackage?.Name ?? record.Id;

  let matches: InstalledSubscriberPackageRecord[];
  if (RECORD_ID.test(value) && value.startsWith(INSTALLED_PACKAGE_PREFIX)) {
    matches = records.filter((record) => to15(record.Id) === to15(value));
  } else if (RECORD_ID.test(value) && value.startsWith(SUBSCRIBER_PACKAGE_PREFIX)) {
    matches = records.filter((record) => to15(record.SubscriberPackageId) === to15(value));
  } else {
    matches = records.filter((record) => name(record) === value);
    if (matches.length === 0) {
      matches = records.filter((record) => name(record).toLowerCase() === value.toLowerCase());
    }
  }

  if (matches.length === 0) {
    const installed = records.map(name).sort();
    throw new SfError(`No installed package matches "${value}".`, 'InstalledPackageNotFoundError', [
      installed.length > 0 ? `Installed packages: ${installed.join(', ')}.` : 'This org has no installed packages.',
    ]);
  }
  if (matches.length > 1) {
    throw new SfError(
      `More than one installed package matches "${value}": ${matches.map((m) => `${name(m)} (${m.Id})`).join(', ')}.`,
      'AmbiguousInstalledPackageError',
      ['Pass the package by its 0A3 or 033 id instead.'],
    );
  }

  const [match] = matches;
  const namespace = match.SubscriberPackage?.NamespacePrefix;
  if (namespace) {
    throw new SfError(
      `"${name(match)}" has the namespace "${namespace}". Salesforce only lets an org remove components from unlocked packages without a namespace.`,
      'NamespacedPackageError',
    );
  }
  return { id: match.Id, subscriberPackageId: match.SubscriberPackageId, name: name(match) };
}

// ---- page parsing ----------------------------------------------------------------------------------

const decodeEntities = (value: string): string =>
  value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');

const cellText = (html: string): string => decodeEntities(html.replace(/<[^<>]*>/g, '')).trim();

/**
 * Where a Remove link's `javascript:` href sends the browser once its `confirm()` is accepted.
 *
 * @param href - The decoded `href` attribute, starting with `javascript:`.
 * @returns A path on the org's own host (with its query string), or `undefined` if the href isn't
 * a Remove link.
 */
function removePathFromHref(href: string): string | undefined {
  let script: string;
  try {
    script = decodeURIComponent(href.replace(/^javascript:/i, ''));
  } catch {
    return undefined;
  }
  const target = /window\.location\s*=\s*'([^'<>]*)'/.exec(script)?.[1];
  // Only a path on the org's own host: never a different origin, never a protocol-relative URL.
  if (target === undefined || !target.startsWith('/') || target.startsWith('//')) return undefined;
  const query = new URLSearchParams(target.slice(target.indexOf('?') + 1));
  return query.get('remove_package_member') === '1' && query.get('p15') ? target : undefined;
}

/**
 * Parses an installed package's components page.
 *
 * The page can hold several related lists; the components table is the one whose rows link to
 * `remove_package_member`. Columns are read by position (Action, Component Name, Parent Object,
 * Type), so this doesn't depend on the user's language.
 *
 * @param html - The page.
 * @returns Its component rows, each with the path its Remove link requests.
 * @throws {SfError} `ComponentsPageNotRecognizedError` when no table on the page looks like the
 * components list.
 */
export function parseInstalledPackageComponentsPage(
  html: string,
): Array<InstalledPackageComponent & { removePath?: string }> {
  const table = [...html.matchAll(/<table\b[^<>]*class="list"[^<>]*>([\s\S]*?)<\/table>/gi)]
    .map((match) => match[1])
    .find((body) => body.includes('remove_package_member'));
  if (table === undefined) {
    throw new SfError(
      "Couldn't find a list of removable components on the installed package's components page.",
      'ComponentsPageNotRecognizedError',
      [
        "The package may have no components that can be removed, or Salesforce may have changed the page. Check the package's View Components page in Setup.",
      ],
    );
  }

  const rows: ParsedRow[] = [];
  for (const [row] of table.matchAll(/<tr\b[^<>]*\bdataRow\b[\s\S]*?<\/tr>/gi)) {
    const cells = [...row.matchAll(/<(td|th)\b[^<>]*>([\s\S]*?)<\/\1>/gi)].map((match) => match[2]);
    if (cells.length < 4) continue;
    const [action, name, parent, type] = cells;

    const href = /<a\b[^<>]*href="(javascript:[^"]*)"/i.exec(action)?.[1];
    const removePath = href === undefined ? undefined : removePathFromHref(decodeEntities(href));
    // The id comes from the Remove link when there is one, otherwise from the name's link.
    const nameHref = /<a\b[^<>]*href="([^"]*)"/i.exec(name)?.[1];
    const id =
      (removePath && new URLSearchParams(removePath.slice(removePath.indexOf('?') + 1)).get('p15')) ??
      (nameHref ? /%2F([a-zA-Z0-9]{15})(?:%3F|\b)/.exec(decodeEntities(nameHref))?.[1] : undefined);
    if (!id) continue;

    const parentLabel = cellText(parent);
    rows.push({
      id: to15(id),
      label: cellText(name),
      ...(parentLabel ? { parentLabel } : {}),
      typeLabel: cellText(type),
      removable: removePath !== undefined,
      ...(removePath ? { removePath } : {}),
    });
  }
  return rows;
}

/** Strips the Remove link's path, which carries a CSRF token, from a row. */
function publicRow(row: ParsedRow): InstalledPackageComponent {
  const copy: Partial<ParsedRow> = { ...row };
  delete copy.removePath;
  return copy as InstalledPackageComponent;
}

/** An error message from a Setup page's message box, if it shows one. */
function pageErrorMessage(html: string): string | undefined {
  const match = /<div\b[^<>]*class="[^"]*\b(?:errorMsg|messageText)\b[^"]*"[^<>]*>([\s\S]*?)<\/div>/i.exec(html);
  const text = match ? cellText(match[1]) : '';
  return text || undefined;
}

// ---- selector resolution ---------------------------------------------------------------------------

/** jsforce reports an unknown type as a SOAP fault, `{ name: 'sf:INVALID_TYPE', errorCode: 'sf:INVALID_TYPE' }`. */
const isInvalidTypeError = (error: unknown): boolean => {
  const { name, errorCode } = (error ?? {}) as { name?: string; errorCode?: string };
  return [name, errorCode].some((value) => value === 'sf:INVALID_TYPE' || value === 'INVALID_TYPE');
};

/**
 * Lists the org's metadata for each type, three types per call. One unknown type fails a whole
 * `listMetadata` call with `INVALID_TYPE`, so a failed batch is retried a type at a time to find
 * which types are unknown without losing the others.
 */
async function listMetadataByType(
  connection: Connection,
  types: string[],
): Promise<{ byType: Map<string, FileProperties[]>; unknownTypes: Set<string> }> {
  const byType = new Map<string, FileProperties[]>();
  const unknownTypes = new Set<string>();

  const collect = (listed: FileProperties | FileProperties[] | null | undefined): void => {
    for (const properties of ([] as FileProperties[]).concat(listed ?? [])) {
      const list = byType.get(properties.type) ?? [];
      list.push(properties);
      byType.set(properties.type, list);
    }
  };

  /* eslint-disable no-await-in-loop -- batches are few, and sequential keeps the API load predictable */
  for (let start = 0; start < types.length; start += LIST_METADATA_BATCH) {
    const batch = types.slice(start, start + LIST_METADATA_BATCH);
    try {
      collect(await connection.metadata.list(batch.map((type) => ({ type }))));
    } catch (error) {
      if (!isInvalidTypeError(error)) throw error;
      for (const type of batch) {
        try {
          collect(await connection.metadata.list([{ type }]));
        } catch (singleError) {
          if (!isInvalidTypeError(singleError)) throw singleError;
          unknownTypes.add(type);
        }
      }
    }
  }
  /* eslint-enable no-await-in-loop */

  return { byType, unknownTypes };
}

/**
 * Resolves selectors to record ids. `Type:FullName` selectors are looked up with `listMetadata`,
 * once per distinct type; record ids pass through.
 *
 * @throws {SfError} `InvalidComponentSelectorError` for a selector that is neither form, and
 * `ComponentNotFoundError` for one that names nothing in the org. Both are thrown before anything
 * is removed, listing every bad selector.
 */
async function resolveSelectors(connection: Connection, selectors: string[]): Promise<ResolvedSelector[]> {
  const invalid: string[] = [];
  const named: Array<{ selector: string; type: string; fullName: string }> = [];
  const resolved = new Map<string, ResolvedSelector>();

  for (const selector of selectors) {
    const separator = selector.indexOf(':');
    if (separator > 0 && separator < selector.length - 1) {
      named.push({
        selector,
        type: selector.slice(0, separator).trim(),
        fullName: selector.slice(separator + 1).trim(),
      });
    } else if (RECORD_ID.test(selector)) {
      resolved.set(selector, { selector, id: to15(selector) });
    } else {
      invalid.push(selector);
    }
  }
  if (invalid.length > 0) {
    throw new SfError(
      `Not a component: ${invalid.map((value) => `"${value}"`).join(', ')}.`,
      'InvalidComponentSelectorError',
      [
        'Name a component as Type:FullName, using its Metadata API type (e.g. ApexClass:MyClass or CustomField:Account.Region__c), or pass its record id.',
      ],
    );
  }

  const { byType, unknownTypes } = await listMetadataByType(connection, [...new Set(named.map((entry) => entry.type))]);

  const notFound: string[] = [];
  for (const entry of named) {
    if (unknownTypes.has(entry.type)) {
      notFound.push(`"${entry.selector}" (unknown metadata type "${entry.type}")`);
      continue;
    }
    // Type names are case-sensitive in the Metadata API; full names are case-insensitive in the org.
    const candidates = byType.get(entry.type) ?? [];
    const match =
      candidates.find((candidate) => candidate.fullName === entry.fullName) ??
      candidates.find((candidate) => candidate.fullName.toLowerCase() === entry.fullName.toLowerCase());
    if (!match?.id) {
      notFound.push(`"${entry.selector}"`);
    } else {
      resolved.set(entry.selector, { ...entry, type: match.type, fullName: match.fullName, id: to15(match.id) });
    }
  }
  if (notFound.length > 0) {
    throw new SfError(`Not found in the org: ${notFound.join(', ')}. Nothing was removed.`, 'ComponentNotFoundError', [
      'Use the Metadata API type name (case-sensitive, e.g. CustomField) and the full name, as they would appear in package.xml.',
    ]);
  }

  return selectors.map((selector) => resolved.get(selector)!);
}

// ---- public API ------------------------------------------------------------------------------------

async function openComponentsPage(
  options: InstalledPackageComponentsOptions,
): Promise<{ installed: InstalledPackageInfo; session: SetupPageClient; path: string }> {
  const installed = await resolveInstalledPackage(options.connection, options.package);
  const path = installedPackageComponentsPath(installed.id);
  const session = options.session ?? (await openSetupSession({ connection: options.connection, probePath: path }));
  return { installed, session, path };
}

async function loadRows(session: SetupPageClient, path: string): Promise<ParsedRow[]> {
  const response = await session.get(path);
  assertSetupPage(response);
  return parseInstalledPackageComponentsPage(response.body);
}

function assertSetupPage(response: SetupResponse): void {
  if (response.status !== 200 || isLoginPage(response)) {
    throw new SfError(
      `Setup answered ${new URL(response.url).pathname} with ${response.status === 200 ? 'its login page' : `HTTP ${response.status}`}.`,
      'SetupSessionError',
      ['Re-authorize the org with `sf org login web`, then run the command again.'],
    );
  }
}

/**
 * Lists the components of a package installed in an org, as its Setup page shows them.
 *
 * @param options - The org connection and the package.
 * @returns The package and its components.
 */
export async function listInstalledPackageComponents(
  options: InstalledPackageComponentsOptions,
): Promise<ListInstalledPackageComponentsResult> {
  const { installed, session, path } = await openComponentsPage(options);
  return { package: installed, components: (await loadRows(session, path)).map(publicRow) };
}

/**
 * Removes components from a package installed in an org, without deleting them from the org — what
 * Setup's Remove link on the package's View Components page does.
 *
 * Every selector is resolved before anything is removed, so one bad selector removes nothing.
 * Components are then removed one at a time, each with the CSRF token from a fresh copy of the
 * page, and each removal is checked by reloading the page. A component that isn't in the package
 * reports `not-in-package` rather than failing, so running the same removal again is harmless.
 *
 * @param options - The org connection, the package, the components, and `dryRun`.
 * @returns The package, and one result per distinct component, in the order given.
 * @throws {SfError} For a package or selector that can't be resolved, or a Setup page that can't be
 * read. A single removal that doesn't take reports `failed` and the rest still run.
 */
export async function removeInstalledPackageComponents(
  options: RemoveInstalledPackageComponentsOptions,
): Promise<RemoveInstalledPackageComponentsResult> {
  const resolvedSelectors = await resolveSelectors(options.connection, options.components);
  // Two selectors for the same component would remove it once and then report it missing.
  const seen = new Set<string>();
  const targets = resolvedSelectors.filter(({ id }) => !seen.has(id) && seen.add(id));

  const { installed, session, path } = await openComponentsPage(options);
  let rows = await loadRows(session, path);
  const results: RemoveComponentResult[] = [];

  for (const [index, target] of targets.entries()) {
    const row = rows.find((candidate) => candidate.id === target.id);
    const base: Omit<RemoveComponentResult, 'status'> = {
      selector: target.selector,
      id: target.id,
      ...(target.type ? { type: target.type, fullName: target.fullName } : {}),
      ...(row ? { component: publicRow(row) } : {}),
    };

    let result: RemoveComponentResult;
    if (!row) {
      result = { ...base, status: 'not-in-package' };
    } else if (!row.removePath) {
      result = { ...base, status: 'failed', error: 'Setup offers no Remove link for this component.' };
    } else if (options.dryRun) {
      result = { ...base, status: 'would-remove' };
    } else {
      // eslint-disable-next-line no-await-in-loop -- each removal needs the token from the page the previous one left
      const response = await session.get(row.removePath);
      assertSetupPage(response);
      // eslint-disable-next-line no-await-in-loop -- the reload verifies this removal and holds the next one's token
      rows = await loadRows(session, path);
      const stillListed = rows.some((candidate) => candidate.id === target.id);
      result = stillListed
        ? {
            ...base,
            status: 'failed',
            error: pageErrorMessage(response.body) ?? 'The component is still listed in the package after removal.',
          }
        : { ...base, status: 'removed' };
    }

    results.push(result);
    options.onProgress?.(result, index, targets.length);
  }

  return { package: installed, results };
}
