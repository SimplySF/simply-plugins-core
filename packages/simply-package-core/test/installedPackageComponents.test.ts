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

import { readFileSync } from 'node:fs';
import type { Connection } from '@salesforce/core';
import type { SetupResponse } from '@simplysf/simply-core';
import { describe, expect, it, vi } from 'vitest';
import {
  installedPackageComponentsPath,
  listInstalledPackageComponents,
  parseInstalledPackageComponentsPage,
  removeInstalledPackageComponents,
  resolveInstalledPackage,
  type SetupPageClient,
} from '../src/installedPackageComponents.js';

const PAGE = readFileSync(
  new URL('./fixtures/installed-package-components/force-di-components.html', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n');

const INSTANCE = 'https://acme.my.salesforce.com';
const PACKAGE_ID = '0A3cb000003yt7yCAA';
const COMPONENTS_PATH = installedPackageComponentsPath(PACKAGE_ID);

const IDS = {
  apexClass: '01pcb00000sBT66',
  customField: '00Ncb00000ygXpp',
  validationRule: '03dcb000007gSiE',
  customMetadataType: '01Icb000009wa9B',
  auraBundle: '0Abcb000003ZN3F',
};

const INSTALLED = [
  {
    Id: PACKAGE_ID,
    SubscriberPackageId: '0335A0000012abcQAA',
    SubscriberPackage: { Name: 'steampunk-force-di', NamespacePrefix: null },
  },
  {
    Id: '0A3cb000003yt38CAA',
    SubscriberPackageId: '0335A00000127hCQAQ',
    SubscriberPackage: { Name: 'steampunk-fflib-apex-mocks', NamespacePrefix: null },
  },
  {
    Id: '0A3cb000003yt99CAA',
    SubscriberPackageId: '0335A0000099zzzQAA',
    SubscriberPackage: { Name: 'Managed Thing', NamespacePrefix: 'mngd' },
  },
];

const LISTED_METADATA: Record<string, Array<{ type: string; fullName: string; id: string }>> = {
  ApexClass: [{ type: 'ApexClass', fullName: 'di_BindingTest', id: `${IDS.apexClass}AAA` }],
  CustomField: [
    { type: 'CustomField', fullName: 'di_Binding__mdt.BindingName__c', id: `${IDS.customField}EAE` },
    { type: 'CustomField', fullName: 'Account.Unpackaged__c', id: '00Ncb00000zzzzzEAE' },
  ],
  ValidationRule: [
    {
      type: 'ValidationRule',
      fullName: 'di_Binding__mdt.BindSequenceNotEmptyWhenBindingNameExist',
      id: `${IDS.validationRule}AAU`,
    },
  ],
  CustomObject: [{ type: 'CustomObject', fullName: 'di_Binding__mdt', id: `${IDS.customMetadataType}EAQ` }],
};

function fakeConnection(): { connection: Connection; list: ReturnType<typeof vi.fn> } {
  // Like the real API: type names are case-sensitive, and one unknown type fails the whole call.
  const list = vi.fn(async (queries: Array<{ type: string }>) => {
    const unknown = queries.find(({ type }) => !(type in LISTED_METADATA) && type !== 'Layout');
    if (unknown) {
      throw Object.assign(new Error(`INVALID_TYPE: Unknown type:${unknown.type}`), {
        name: 'sf:INVALID_TYPE',
        errorCode: 'sf:INVALID_TYPE',
      });
    }
    return queries.flatMap(({ type }) => LISTED_METADATA[type] ?? []);
  });
  const connection = {
    tooling: { query: vi.fn(async () => ({ records: INSTALLED })) },
    metadata: { list },
  } as unknown as Connection;
  return { connection, list };
}

/**
 * A fake Setup session over the fixture page: it drops removed rows from the page, and gives every
 * load of the page its own tokens so a test can tell which load a Remove request came from.
 */
function fakeSession(options: { ignoreRemovals?: boolean } = {}) {
  const members = new Set(Object.values(IDS));
  const requests: string[] = [];
  let loads = 0;

  const render = (): string => {
    loads++;
    return PAGE.replace(/<tr\b[^<>]*dataRow[\s\S]*?<\/tr>/g, (row) => {
      const id = /p15%3D([A-Za-z0-9]{15})/.exec(row)?.[1];
      return id && members.has(id) ? row : '';
    }).replaceAll(/FAKE-TOKEN-(\d+)/g, `FAKE-TOKEN-$1-LOAD${loads}`);
  };

  const get = vi.fn(async (path: string): Promise<SetupResponse> => {
    requests.push(path);
    const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
    if (query.get('remove_package_member') === '1') {
      if (!options.ignoreRemovals) members.delete(query.get('p15')!);
      return { status: 200, url: `${INSTANCE}${path}`, body: '<html>package detail</html>' };
    }
    return { status: 200, url: `${INSTANCE}${path}`, body: render() };
  });

  const session: SetupPageClient = { get };
  return { session, get, requests, members, loads: () => loads };
}

const removeRequests = (requests: string[]): string[] =>
  requests.filter((path) => path.includes('remove_package_member'));

describe('parseInstalledPackageComponentsPage', () => {
  it('reads every row of the components table, with labels as the page shows them', () => {
    const rows = parseInstalledPackageComponentsPage(PAGE);

    expect(rows.map((row) => ({ ...row, removePath: undefined }))).toEqual([
      { id: IDS.apexClass, label: 'di_BindingTest', typeLabel: 'Apex Class', removable: true },
      {
        id: IDS.customField,
        label: 'Binding Name',
        parentLabel: 'Binding',
        typeLabel: 'Custom Field',
        removable: true,
      },
      {
        id: IDS.validationRule,
        label: 'BindSequenceNotEmptyWhenBindingNameExist',
        parentLabel: 'Binding',
        typeLabel: 'Validation Rule',
        removable: true,
      },
      { id: IDS.customMetadataType, label: 'Binding', typeLabel: 'Custom Metadata Type', removable: true },
      {
        id: IDS.auraBundle,
        label: 'di_injectorAttributeChangeEvent',
        typeLabel: 'Aura Component Bundle',
        removable: true,
      },
    ]);
  });

  it('decodes the Remove link into a same-host path carrying the component id and its token', () => {
    const [row] = parseInstalledPackageComponentsPage(PAGE);
    const url = new URL(row.removePath!, INSTANCE);

    expect(url.origin).toBe(INSTANCE);
    expect(url.pathname).toBe('/0A3cb000003yt7y');
    expect(url.searchParams.get('p15')).toBe(IDS.apexClass);
    expect(url.searchParams.get('remove_package_member')).toBe('1');
    expect(url.searchParams.get('_CONFIRMATIONTOKEN')).toMatch(/^FAKE-TOKEN-1/);
  });

  it('keeps a row without a Remove link, taking its id from the name link', () => {
    const page = PAGE.replace(/<a href="javascript:if[^"]*"[^<>]*>Remove<\/a>/, '');
    const [row] = parseInstalledPackageComponentsPage(page);

    expect(row).toEqual({ id: IDS.apexClass, label: 'di_BindingTest', typeLabel: 'Apex Class', removable: false });
  });

  it('ignores a Remove link that points anywhere but the org itself', () => {
    const page = PAGE.replace('window.location%3D%27%2F0A3', 'window.location%3D%27%2F%2Fevil.example%2F0A3');
    const [row] = parseInstalledPackageComponentsPage(page);

    expect(row.removable).toBe(false);
    expect(row.removePath).toBeUndefined();
  });

  it.each([
    ['protocol-relative', '%2F%2Fevil.example%2F0A3'],
    ['absolute', 'https%3A%2F%2Fevil.example%2F0A3'],
    ['javascript:', 'javascript%3Aalert(1)%2F%2F%2F0A3'],
  ])('accepts only an org path as the target, whatever the href scheme: %s target', (_, target) => {
    for (const scheme of ['javascript:', 'data:text/html,', 'vbscript:', 'JavaScript:']) {
      const page = PAGE.replace('href="javascript:', `href="${scheme}`).replace(
        'window.location%3D%27%2F0A3',
        `window.location%3D%27${target}`,
      );
      const [row] = parseInstalledPackageComponentsPage(page);

      expect(row.removable, scheme).toBe(false);
    }
  });

  it('fails on a page without a components table', () => {
    expect(() =>
      parseInstalledPackageComponentsPage(
        '<html><table class="list"><tr><td>No records to display</td></tr></table></html>',
      ),
    ).toThrow(expect.objectContaining({ name: 'ComponentsPageNotRecognizedError' }));
  });

  // Trimmed from a real org's page once its last component was removed.
  const EMPTY_LIST =
    '<h3>Metadata Components Included in Package</h3><table class="list" border="0" cellspacing="0" cellpadding="0"><tr class="headerRow"><th scope="col" class="noRowsHeader">No package components defined</th></tr> </table>';

  it('reads a package with no components left as no rows', () => {
    expect(parseInstalledPackageComponentsPage(`<html>${EMPTY_LIST}</html>`)).toEqual([]);
  });

  it('fails when a list has data rows but none of them can be removed', () => {
    const otherList =
      '<table class="list"><tr class="dataRow"><th scope="row"><a href="/0Ho000000000001">Remote</a></th><td>x</td><td>y</td><td>z</td></tr></table>';
    expect(() => parseInstalledPackageComponentsPage(`<html>${EMPTY_LIST}${otherList}</html>`)).toThrow(
      expect.objectContaining({ name: 'ComponentsPageNotRecognizedError' }),
    );
  });
});

describe('parseInstalledPackageComponentsPage on hostile input', () => {
  /** The fixture with the first row's Component Name cell replaced. */
  const withName = (nameCellHtml: string): string =>
    PAGE.replace(/(<th scope="row"[^>]*>)[\s\S]*?(<\/th>)/, `$1${nameCellHtml}$2`);

  it.each([
    ['an escaped tag', '&lt;script&gt;alert(1)&lt;/script&gt;', '<script>alert(1)</script>'],
    ['a doubly escaped tag', '&amp;lt;script&amp;gt;', '&lt;script&gt;'],
    ['a numerically escaped ampersand', '&#38;lt;b&#38;gt;', '&lt;b&gt;'],
    ['a tag split around another tag', '<scr<b>x</b>ipt>Name', 'xipt>Name'],
    ['an unclosed tag at the end', 'Name<script', 'Name'],
  ])('reads %s in a label as text, decoding once', (_, cell, label) => {
    const [row] = parseInstalledPackageComponentsPage(withName(cell));

    expect(row.label).toBe(label);
  });

  it('decodes each character reference once, leaving unknown ones alone', () => {
    const [row] = parseInstalledPackageComponentsPage(withName('A&nbsp;&amp;&#x42;&#67;&unknown;&#0;'));

    expect(row.label).toBe('A &BC&unknown;&#0;');
  });

  it.each([
    ['many unclosed list tables', '<table class="list">'.repeat(50_000)],
    ['one tag repeating its class', `<table ${'class="list" '.repeat(50_000)}`],
    ['many unclosed rows', `<table class="list">remove_package_member${'<tr class="dataRow">'.repeat(50_000)}</table>`],
    [
      'many unclosed cells',
      `<table class="list">remove_package_member<tr class="dataRow">${'<td>'.repeat(50_000)}</tr></table>`,
    ],
    [
      'many unclosed tags in a cell',
      `<table class="list"><tr class="dataRow"><td>remove_package_member</td><td>${'<'.repeat(50_000)}</td><td></td><td></td></tr></table>`,
    ],
  ])('parses %s in linear time', (_, html) => {
    const started = performance.now();
    try {
      parseInstalledPackageComponentsPage(html);
    } catch {
      // Whether it parses or is refused, only the time matters here.
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('ignores a table whose class only contains "list"', () => {
    expect(() => parseInstalledPackageComponentsPage(PAGE.replaceAll('class="list"', 'class="listing"'))).toThrow(
      expect.objectContaining({ name: 'ComponentsPageNotRecognizedError' }),
    );
  });
});

describe('resolveInstalledPackage', () => {
  it.each([
    ['its name', 'steampunk-force-di'],
    ['its name in another case', 'STEAMPUNK-FORCE-DI'],
    ['its 18-character 0A3 id', PACKAGE_ID],
    ['its 15-character 0A3 id', PACKAGE_ID.slice(0, 15)],
    ['its 033 id', '0335A0000012abcQAA'],
  ])('finds the package by %s', async (_, value) => {
    const { connection } = fakeConnection();

    await expect(resolveInstalledPackage(connection, value)).resolves.toEqual({
      id: PACKAGE_ID,
      subscriberPackageId: '0335A0000012abcQAA',
      name: 'steampunk-force-di',
    });
  });

  it('names the installed packages when nothing matches', async () => {
    const { connection } = fakeConnection();

    await expect(resolveInstalledPackage(connection, 'nope')).rejects.toMatchObject({
      name: 'InstalledPackageNotFoundError',
      actions: ['Installed packages: Managed Thing, steampunk-fflib-apex-mocks, steampunk-force-di.'],
    });
  });

  it('refuses a namespaced package', async () => {
    const { connection } = fakeConnection();

    await expect(resolveInstalledPackage(connection, 'Managed Thing')).rejects.toMatchObject({
      name: 'NamespacedPackageError',
    });
  });
});

describe('listInstalledPackageComponents', () => {
  it('lists the components without exposing the Remove links', async () => {
    const { connection } = fakeConnection();
    const { session, requests } = fakeSession();

    const result = await listInstalledPackageComponents({ connection, package: 'steampunk-force-di', session });

    expect(result.package.id).toBe(PACKAGE_ID);
    expect(result.components).toHaveLength(5);
    expect(JSON.stringify(result)).not.toContain('TOKEN');
    expect(requests).toEqual([COMPONENTS_PATH]);
  });
});

describe('removeInstalledPackageComponents', () => {
  it('removes components named by Type:FullName or id concurrently, and verifies them with one reload', async () => {
    const { connection } = fakeConnection();
    const { session, requests, members } = fakeSession();

    const { results } = await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session,
      components: ['CustomField:di_Binding__mdt.BindingName__c', `${IDS.apexClass}AAA`],
    });

    expect(results).toEqual([
      expect.objectContaining({
        selector: 'CustomField:di_Binding__mdt.BindingName__c',
        id: IDS.customField,
        type: 'CustomField',
        fullName: 'di_Binding__mdt.BindingName__c',
        status: 'removed',
      }),
      expect.objectContaining({ selector: `${IDS.apexClass}AAA`, id: IDS.apexClass, status: 'removed' }),
    ]);
    expect(results[0].component).toMatchObject({ label: 'Binding Name', parentLabel: 'Binding' });
    expect(members.has(IDS.customField)).toBe(false);
    expect(members.has(IDS.apexClass)).toBe(false);

    // page, both removes with that page's tokens, then one page to verify both.
    const removals = removeRequests(requests);
    expect(requests).toHaveLength(4);
    expect(removals).toHaveLength(2);
    for (const removal of removals) expect(removal).toMatch(/FAKE-TOKEN-\d+-LOAD1\b/);
  });

  it('keeps at most `concurrency` removals in flight', async () => {
    const { connection } = fakeConnection();
    const { session, get } = fakeSession();
    const render = get.getMockImplementation()!;
    let inFlight = 0;
    let peak = 0;
    get.mockImplementation(async (path: string) => {
      if (!path.includes('remove_package_member')) return render(path);
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return render(path);
    });

    const { results } = await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session,
      concurrency: 2,
      components: [IDS.apexClass, IDS.customField, IDS.validationRule, IDS.auraBundle],
    });

    expect(results.map(({ status }) => status)).toEqual(Array(4).fill('removed'));
    expect(peak).toBe(2);
  });

  it('reports each Remove request with onRemoveSent, before the reload that verifies them', async () => {
    const { connection } = fakeConnection();
    const { session, loads } = fakeSession();
    const sent: Array<[number, number, number]> = [];

    await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session,
      components: [IDS.apexClass, IDS.customField, IDS.validationRule],
      // How many page loads had happened when each request was reported: only the first.
      onRemoveSent: (count, total) => sent.push([count, total, loads()]),
    });

    expect(sent).toEqual([
      [1, 3, 1],
      [2, 3, 1],
      [3, 3, 1],
    ]);

    const dryRunSent = vi.fn();
    await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session: fakeSession().session,
      components: [IDS.auraBundle],
      dryRun: true,
      onRemoveSent: dryRunSent,
    });
    expect(dryRunSent).not.toHaveBeenCalled();
  });

  it('retries a removal that did not take on its own, with a fresh token', async () => {
    const { connection } = fakeConnection();
    const { session, get } = fakeSession();
    const render = get.getMockImplementation()!;
    let dropped = false;
    get.mockImplementation(async (path: string) => {
      // The first Remove request for the Apex class is ignored, as if it lost a race.
      if (!dropped && path.includes(`p15=${IDS.apexClass}`)) {
        dropped = true;
        return { status: 200, url: `${INSTANCE}${path}`, body: '<html>package detail</html>' };
      }
      return render(path);
    });

    const { results } = await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session,
      components: [IDS.apexClass, IDS.customField],
    });

    expect(dropped).toBe(true);
    expect(results.map(({ status }) => status)).toEqual(['removed', 'removed']);
    const apexRemovals = removeRequests(get.mock.calls.map(([path]) => path)).filter((path) =>
      path.includes(`p15=${IDS.apexClass}`),
    );
    expect(apexRemovals).toHaveLength(2);
    expect(apexRemovals[1]).toMatch(/FAKE-TOKEN-\d+-LOAD2\b/);
  });

  it('matches the full name without regard to case', async () => {
    const { connection } = fakeConnection();
    const { session } = fakeSession();

    const { results } = await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session,
      components: ['CustomObject:DI_BINDING__MDT'],
    });

    expect(results[0]).toMatchObject({ id: IDS.customMetadataType, type: 'CustomObject', fullName: 'di_Binding__mdt' });
  });

  it('names an unknown metadata type without losing the other types in its batch', async () => {
    const { connection, list } = fakeConnection();
    const { session, get } = fakeSession();

    await expect(
      removeInstalledPackageComponents({
        connection,
        package: 'steampunk-force-di',
        session,
        components: ['ApexClass:di_BindingTest', 'customobject:di_Binding__mdt', 'Layout:Nope-Layout'],
      }),
    ).rejects.toMatchObject({
      name: 'ComponentNotFoundError',
      message:
        'Not found in the org: "customobject:di_Binding__mdt" (unknown metadata type "customobject"), "Layout:Nope-Layout". Nothing was removed.',
    });
    // The batch failed, so each type was listed on its own.
    expect(list).toHaveBeenCalledTimes(4);
    expect(get).not.toHaveBeenCalled();
  });

  it('passes through a listMetadata failure that is not an unknown type', async () => {
    const { connection, list } = fakeConnection();
    list.mockRejectedValueOnce(Object.assign(new Error('boom'), { errorCode: 'sf:REQUEST_LIMIT_EXCEEDED' }));
    const { session } = fakeSession();

    await expect(
      removeInstalledPackageComponents({
        connection,
        package: 'steampunk-force-di',
        session,
        components: ['ApexClass:di_BindingTest'],
      }),
    ).rejects.toThrow('boom');
  });

  it('reports a component that exists but is not in the package as not-in-package', async () => {
    const { connection } = fakeConnection();
    const { session, requests } = fakeSession();

    const { results } = await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session,
      components: ['CustomField:Account.Unpackaged__c'],
    });

    expect(results).toEqual([expect.objectContaining({ status: 'not-in-package' })]);
    expect(removeRequests(requests)).toEqual([]);
  });

  it('removes nothing when any selector fails to resolve, and names every bad one', async () => {
    const { connection } = fakeConnection();
    const { session, get } = fakeSession();

    await expect(
      removeInstalledPackageComponents({
        connection,
        package: 'steampunk-force-di',
        session,
        components: ['ApexClass:di_BindingTest', 'ApexClass:Missing', 'CustomField:Account.Nope__c'],
      }),
    ).rejects.toMatchObject({
      name: 'ComponentNotFoundError',
      message: 'Not found in the org: "ApexClass:Missing", "CustomField:Account.Nope__c". Nothing was removed.',
    });
    expect(get).not.toHaveBeenCalled();
  });

  it('rejects a selector that is neither Type:FullName nor a record id', async () => {
    const { connection, list } = fakeConnection();
    const { session, get } = fakeSession();

    await expect(
      removeInstalledPackageComponents({
        connection,
        package: 'steampunk-force-di',
        session,
        components: ['di_BindingTest'],
      }),
    ).rejects.toMatchObject({ name: 'InvalidComponentSelectorError' });
    expect(list).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('lists metadata once per distinct type, at most three types per call', async () => {
    const { connection, list } = fakeConnection();
    const { session } = fakeSession();

    await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session,
      dryRun: true,
      components: [
        'ApexClass:di_BindingTest',
        'CustomField:di_Binding__mdt.BindingName__c',
        'ValidationRule:di_Binding__mdt.BindSequenceNotEmptyWhenBindingNameExist',
        'CustomObject:di_Binding__mdt',
        'ApexClass:di_BindingTest',
      ],
    });

    expect(list.mock.calls.map(([queries]) => (queries as Array<{ type: string }>).map(({ type }) => type))).toEqual([
      ['ApexClass', 'CustomField', 'ValidationRule'],
      ['CustomObject'],
    ]);
  });

  it('reports what it would remove on a dry run, removing nothing', async () => {
    const { connection } = fakeConnection();
    const { session, requests, members } = fakeSession();

    const { results } = await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session,
      dryRun: true,
      components: ['ApexClass:di_BindingTest', 'CustomField:Account.Unpackaged__c'],
    });

    expect(results.map(({ status }) => status)).toEqual(['would-remove', 'not-in-package']);
    expect(removeRequests(requests)).toEqual([]);
    expect(members.size).toBe(5);
  });

  it('handles a component named twice once', async () => {
    const { connection } = fakeConnection();
    const { session, requests } = fakeSession();

    const { results } = await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session,
      components: ['ApexClass:di_BindingTest', IDS.apexClass],
    });

    expect(results).toEqual([expect.objectContaining({ selector: 'ApexClass:di_BindingTest', status: 'removed' })]);
    expect(removeRequests(requests)).toHaveLength(1);
  });

  it('reports a removal that did not take as failed, and carries on with the rest', async () => {
    const { connection } = fakeConnection();
    const { session } = fakeSession({ ignoreRemovals: true });
    const progress = vi.fn();

    const { results } = await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session,
      components: ['ApexClass:di_BindingTest', 'CustomObject:di_Binding__mdt'],
      onProgress: progress,
    });

    expect(results.map(({ status }) => status)).toEqual(['failed', 'failed']);
    expect(results[0].error).toBe('The component is still listed in the package after removal.');
    expect(progress).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenLastCalledWith(results[1], 1, 2);
    expect(JSON.stringify(results)).not.toContain('TOKEN');
  });

  it("reports the error a failed removal's page shows, as text", async () => {
    const { connection } = fakeConnection();
    const { session, get } = fakeSession({ ignoreRemovals: true });
    const render = get.getMockImplementation()!;
    get.mockImplementation(async (path: string) => {
      const response = await render(path);
      return path.includes('remove_package_member')
        ? {
            ...response,
            body: '<div class="pbBody"><div class="messageText errorM3"><span><h4>Error:</h4></span>Can&#39;t remove &lt;this&gt;.</div></div>',
          }
        : response;
    });

    const { results } = await removeInstalledPackageComponents({
      connection,
      package: 'steampunk-force-di',
      session,
      components: ['ApexClass:di_BindingTest'],
    });

    expect(results[0]).toMatchObject({ status: 'failed', error: "Error:Can't remove <this>." });
  });

  it('fails with a session error when Setup answers with its login page', async () => {
    const { connection } = fakeConnection();
    const session: SetupPageClient = {
      get: vi.fn(async () => ({
        status: 200,
        url: 'https://login.salesforce.com/?startURL=x',
        body: '<form id="login_form"></form>',
      })),
    };

    await expect(
      removeInstalledPackageComponents({
        connection,
        package: 'steampunk-force-di',
        session,
        components: [IDS.apexClass],
      }),
    ).rejects.toMatchObject({ name: 'SetupSessionError' });
  });
});
