# 0069 — Removing components from an installed unlocked package

**Status:** Planned
**Package:** `packages/simply-package-core` (new module); `packages/simply-core` (`SetupSession`
moves here from `packages/simply-settings-core`). The consumer command lands in `simply-plugins`'
`simply-package`, with its own design doc there.
**Date:** 2026-12-01

## Problem

A subscriber org can take a component out of an installed no-namespace unlocked package without
deleting it from the org: Setup → Installed Packages → the package → **View Components** →
**Remove**. Teams do this when moving metadata from one package to another, or when breaking up
a happy-soup package, before the package that will own the metadata next is installed. It is done
one component at a time, by hand, in every org: every sandbox and production. Twenty components
in five orgs is a hundred confirm dialogs, and nothing records which ones were done.

There is no API for it. The Metadata API, the Tooling API, and `sf package` all lack this operation.
The supported route, deprecating the component in the package source and releasing a new
version, is the package owner's tool, and it doesn't help an org that has to drop the component
before that version exists.

## Decision

Add `listInstalledPackageComponents` and `removeInstalledPackageComponents` to
`@simplysf/simply-package-core`. They replay what the Setup page's Remove link does: a GET
carrying a per-link CSRF token that is read from the components page. This runs over the existing
`SetupSession` (the CLI's access token presented as the `sid` cookie; see
[0042](0042-settings-address-states.md)), which moves from `simply-settings-core` to `simply-core`
so a second package can use it. `simply-settings-core` keeps re-exporting it, so the move doesn't
break anything. Components are named the way `package.xml` names them (`Type:FullName`) and are
resolved to record IDs through Metadata API `listMetadata`, because the page shows labels, not API
names. Every removal is verified by reloading the page.

The CLI commands (`simply package component list` and `simply package component remove`) are thin
consumers in `simply-plugins`.

## Findings: how the Setup page works

Observed on 2026-12-01 in a scratch org from the steampunk Dev Hub, with
`steampunk-fflib-apex-mocks` 1.3.0.2 and `steampunk-force-di` 1.4.0.1 installed.

| Step              | Request                                                                                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package detail    | `GET /{0A3 id, 15 chars}?isdtp=p1`                                                                                                                               |
| View Components   | `GET /{0A3 id}?pkgComp=show&isdtp=p1`. Every member came back on one page (39 rows). `rowsperlist=` is honored.                                                  |
| Remove (one link) | `GET /{0A3 id}?isdtp=p1&retURL=%2F{0A3 id}&p15={component id, 15 chars}&remove_package_member=1&_CONFIRMATIONTOKEN={token}`, behind a JS `confirm()` in the href |

- Each row is `<tr class="dataRow">`. The columns are Action (the Remove link), Component Name,
  Parent Object, and Type. The link's `title` is `Remove - Record N - {name}`.
- `_CONFIRMATIONTOKEN` is different for every link, so it can't be built locally; it has to be read
  from the page.
- **Fields and objects are shown by label.** `di_Binding__mdt.BindingName__c` is shown as
  "Binding Name" with parent "Binding". Labels aren't unique and aren't what anyone has in source
  control, so matching by page text is unreliable.
- `listMetadata` returns the same record IDs as `p15`, once cut to 15 characters. Checked for
  ApexClass, ApexComponent, AuraDefinitionBundle, CustomField, CustomObject (custom setting and
  custom metadata type), Layout, ListView, and ValidationRule.
- After a removal, the component's `listMetadata` `manageableState` changes from
  `installedEditable` to `unmanaged`, and its record ID stays the same. The component stays in the
  org.
- **Removing an object doesn't remove its children.** Removing `di_Configurations__c` left its two
  custom fields in the package.
- The `sid`-cookie `SetupSession` reaches the page directly. A `frontdoor.jsp?sid=` login also
  works, but [0042](0042-settings-address-states.md) already rejected it because it puts the token
  in a URL.

## Behavior

### Library API (`simply-package-core`)

```ts
listInstalledPackageComponents(options: {
  connection: Connection;
  package: string;              // see "Package resolution"
  session?: SetupPageClient;    // an open Setup session to reuse; opened from `connection` by default
}): Promise<{ package: InstalledPackageInfo; components: InstalledPackageComponent[] }>;

removeInstalledPackageComponents(options: {
  connection: Connection;
  package: string;
  components: string[];         // see "Component selection"
  session?: SetupPageClient;
  dryRun?: boolean;
  concurrency?: number;         // Remove requests in flight at once; default 5
  onProgress?: (result: RemoveComponentResult, index: number, total: number) => void;
  onRemoveSent?: (sent: number, total: number) => void; // each Remove request in step 2 returning
}): Promise<{ package: InstalledPackageInfo; results: RemoveComponentResult[] }>;

type InstalledPackageInfo = { id: string /* 0A3 */; subscriberPackageId: string /* 033 */; name: string };

type InstalledPackageComponent = {
  id: string;                   // 15-char record id, as the page has it
  label: string;                // "Component Name" column
  parentLabel?: string;         // "Parent Object" column
  typeLabel: string;            // "Type" column, e.g. "Custom Field"
  removable: boolean;           // whether the row has a Remove link
};

type RemoveComponentResult = {
  selector: string;             // what the caller asked for
  id: string;
  type?: string;                // Metadata API type, when resolved by name
  fullName?: string;
  component?: InstalledPackageComponent; // its row, when it was in the package
  status: 'removed' | 'would-remove' | 'not-in-package' | 'failed';
  error?: string;
};
```

`resolveInstalledPackage`, `parseInstalledPackageComponentsPage`, and `installedPackageComponentsPath`
are exported too, for a consumer that wants to show the package before asking for confirmation.
Returning the resolved package alongside the rows serves the same purpose: the CLI names it in
its prompt and output without a second query.

### Package resolution

| `package` value   | Resolved by                                                  |
| ----------------- | ------------------------------------------------------------ |
| `0A3…` (15 or 18) | `InstalledSubscriberPackage.Id`                              |
| `033…`            | `InstalledSubscriberPackage.SubscriberPackageId`             |
| anything else     | `SubscriberPackage.Name`, exact match, then case-insensitive |

- No match: error, listing the installed package names.
- More than one match: error.
- A namespaced package: refused before any request is made. The UI offers Remove only for
  no-namespace unlocked packages.
- `InstalledSubscriberPackage` can't be filtered on `SubscriberPackage.Name` ("field 'Name' can
  not be filtered in a query call"), so every installed package is read and matched in code.

### Component selection

| Selector                   | Example                               | Resolved by                                                      |
| -------------------------- | ------------------------------------- | ---------------------------------------------------------------- |
| `Type:FullName`            | `CustomField:di_Binding__mdt.Type__c` | `listMetadata({ type })`, exact `fullName`, then cut to 15 chars |
| record ID (15 or 18 chars) | `00Ncb00000ygXpu`                     | used as is, cut to 15 chars                                      |

- `Type` is the Metadata API type name, as in `package.xml`. It is **case-sensitive**: the API
  answers `customobject` with `INVALID_TYPE`. The full name is matched exactly first, then without
  regard to case.
- `listMetadata` is called once per distinct type, three types per call (its per-call limit). One
  unknown type fails a whole call with `sf:INVALID_TYPE`, so a failed batch is retried a type at a
  time, and the error names each unknown type: `"customobject:X" (unknown metadata type
"customobject")`.
- Two selectors for the same component are handled once, under the first selector.
- **All-or-nothing validation:** every selector is resolved before anything is removed. A selector
  that matches nothing in the org (unknown type, or no such `fullName`) fails the whole run, and
  nothing is removed.
- A selector that resolves in the org but isn't on the package's components page reports
  `not-in-package` and is not an error. This is what makes re-running the command in CI safe.

### Removal

The components page (`?pkgComp=show&isdtp=p1&rowsperlist=5000`) is loaded once, and then:

1. For each component, find the row whose `p15` matches. If it isn't there, report
   `not-in-package`.
2. GET every remaining row's Remove URL, each with its own token from that one page load, at most
   `concurrency` (default 5) at a time.
3. Load the page again. Each removed row must be gone: `removed`. A row that is still listed is
   tried once more on its own, with the token from the latest page, followed by another reload. If
   it is still there: `failed`, with the error message its Remove response showed, if any. The run
   continues with the other components.

So N removals cost N Remove requests and 2 page loads, plus a Remove and a reload for each retry.
Before this, components were removed one at a time with a reload after each (N + 1 page loads).
Each page load takes 1.3–5 s in a scratch org and each Remove 1.2–2 s, so that came to about 3–7 s
per component. Measured in a scratch org: 21 components removed in 13.9 s end to end, including
package resolution and opening the session.

A token stays valid while other members of the package are removed. This was checked in a scratch
org: 4 and then 10 Remove requests sent at once with tokens from one page load all took. The retry
in step 3 covers an org where that doesn't hold.

`onProgress` is called once per component, in result order, as soon as that result and every
result before it are known. During step 2 nothing new is known, so progress stops there and then
catches up after the reload.

`onRemoveSent(sent, total)` is called each time a step 2 Remove request returns, so a caller can
show progress while the requests run, which is most of the time a removal takes (the command shows
a progress bar; `simply-plugins` 0072). `total` is the number of Remove requests in step 2, which
leaves out `not-in-package` components. A request that returns isn't yet a removal that worked: only
the reload in step 3 says that, so the callback reports requests, not results, and retries in step 3
don't call it. It isn't called with `dryRun`, or when there is nothing to remove.

With `dryRun`, step 1 runs for every component (so `not-in-package` is still accurate), and the
rest report `would-remove`.

### Errors and safety

- The components table is found by structure, not by its header text, which follows the user's
  language: it is the `class="list"` table whose rows link to `remove_package_member`. (The page
  has other related lists; an empty one renders "No records to display".) Columns are read by
  position. With no such table, the run fails with `ComponentsPageNotRecognizedError`, unless the
  page shows an empty list: a package with no components left renders its list as a single
  `noRowsHeader` header row ("No package components defined", in the user's language). A page
  where some list shows `noRowsHeader` and no list has a `dataRow` is read as no components.
  Without this, removing a package's last component reported an error even though the removal had
  worked.
- The page is untrusted input, so it is parsed with forward `indexOf` scans, not regular expressions
  over the whole document. Parsing stays linear on any input. CodeQL flagged the first, regex-based
  version on #321 for polynomial backtracking. Tags are dropped from cell text in one pass before
  character references are decoded once, so a label is always plain text: `&lt;script&gt;` comes
  out as the text `<script>`, and `&amp;lt;` as `&lt;`.
- A Remove link is only followed if it decodes to a path on the org's own host (it starts with `/`
  but not `//`) and carries `remove_package_member=1` and `p15`.
- Session errors (login page, missing scope, identity verification) are `SetupSession`'s existing
  `SetupSessionError` messages. The session is opened with the components page as its `probePath`,
  so a user who can open that page isn't refused over the address-state page.
- The access token and `_CONFIRMATIONTOKEN` values never appear in output, logs, or errors.

### CLI (in `simply-plugins`, summary only)

```
simply package component list   --target-org <org> --package <pkg>
simply package component remove --target-org <org> --package <pkg>
    (--component <Type:FullName|id> ... | --manifest package.xml) [--dry-run] [--no-prompt]
```

- `--manifest` reads a `package.xml` and turns each `<members>` and `<name>` pair into a selector.
- The command prompts before removing, unless `--no-prompt` or `--dry-run` is given.
- `--json` returns `RemoveComponentResult[]`.
- The exit code is non-zero if any result is `failed`.

## Alternatives considered

- **Browser automation (Playwright or Puppeteer).** It survives markup changes better, but it adds a
  browser download to a CLI plugin and makes each run slow and flaky in CI. The HTTP replay turned
  out to be a plain GET, so a browser buys little.
- **A supported API.** There isn't one. Not in the Metadata API, the Tooling API
  (`InstalledSubscriberPackage` is read-only), or `@salesforce/packaging`. If one appears, these
  two functions are where it slots in.
- **Deprecating in source and upgrading the package.** This is the supported route, and it's still
  the right one for the package owner. But it needs a new package version, and it doesn't cover an
  org that has to drop the component first, such as before another package that claims the same
  metadata is installed.
- **Building the Remove URL locally.** The `_CONFIRMATIONTOKEN` is per link, and checked by the
  server.
- **Matching on the page's Component Name and Type columns.** It works for Apex classes, but fields,
  objects, and layouts are shown by label. A label can repeat, and a label is not what a
  `package.xml` contains. The prototype matched names this way, and it couldn't address
  `CustomField:di_Binding__mdt.Type__c` at all.
- **`frontdoor.jsp?sid=` login.** It works, but it puts the token in a URL. See 0042.
- **`simply-package-core` depending on `simply-settings-core` for `SetupSession`.** That would make
  the package library depend on the settings library just for an HTTP session. `SetupSession` isn't
  about settings, so it moves to `simply-core`.
- **Removing one at a time, reloading after each.** This was the first version. It assumed that each
  removal needed a token from a page loaded after the previous removal. It didn't: tokens from one
  load all stay valid (see "Removal"). At 3–7 s per component, packages with dozens of members were
  slow to clean up. Results stay exact without it, because each component is still checked against
  the reloaded page.

## Implementation plan

1. `simply-core`: move `setupSession.ts` to `src/setup/setupSession.ts` and export it from the
   index. Add an optional `probePath` to `OpenSetupSessionOptions`; the default stays
   `/i18n/ConfigureNewState.apexp`, so the address-state flow doesn't change. Move its tests too.
2. `simply-settings-core`: re-export `SetupSession`, `openSetupSession`, and the rest from
   `simply-core` under the same names, and delete the local copy. `test/index.test.ts` must still
   pass unchanged.
3. `simply-package-core`: add `src/installedPackageComponents.ts`. It holds package resolution, the
   page parser (`parseInstalledPackageComponentsPage(html)`, exported for tests), selector
   resolution through `listMetadata`, and the two public functions. Export them from the index and
   add them to `test/index.test.ts`.
4. Update the `simply-package-core` README and its site guide.
5. In `simply-plugins`: write a design doc for the commands, then add the commands to
   `simply-package`, plus messages, README, and `command-snapshot.json`.

## Testing

- **Parser unit tests**, against fixture HTML trimmed from the real page, with tokens replaced.
  They cover: an Apex class row, a custom field row (label plus parent), a row with no Remove link,
  an unrecognized layout, and `&`-entities and URL encoding inside the `javascript:` href.
- **Resolution unit tests**, with `listMetadata` stubbed. They cover: `Type:FullName` mapped to a
  15-char ID, an 18-char ID passed as a selector, an unknown fullName failing the whole run before
  any request, `listMetadata` being called once per distinct type in batches of three, and
  `not-in-package`.
- **Removal unit tests**, with an `undici` `MockAgent`. They cover: page → Remove → page, ending in
  `removed`. A row that is still there afterwards ends in `failed`, and the run continues. With
  `dryRun`, no Remove URL is requested. Every Remove uses a token from the first page load, one
  reload verifies them all, no more than `concurrency` removals are in flight, `onRemoveSent`
  counts each Remove request up to the total before the reload, and a removal that didn't take is
  retried with a token from the reload. A page with an empty components list reads as
  no components. The token never appears in an error message.
- **NUT**, with the command in `simply-plugins`, which is where this workspace's NUTs live: create a
  scratch org and install `steampunk-force-di` (it has no dependencies). Remove one Apex class, one
  custom field, and one validation rule by `Type:FullName`. Assert that `listMetadata` now shows
  `manageableState: unmanaged` for each. Then re-run the command and assert every result is
  `not-in-package`.
- **Manual run of the library**, before the command existed (2026-12-01, scratch org, `force-di`).
  `list` returned 39 components. A dry run reported two `would-remove`. A run with an unknown type
  and an unknown name was refused with both named, and the component count was unchanged. A
  removal by `Type:FullName` reported both `removed`, and `listMetadata` then showed `unmanaged`
  for each. A re-run reported both `not-in-package`.

## Decided

- **Command name:** `simply package component list|remove`, chosen over `simply package installed
component …` (which would mirror `sf package installed list`) because it is shorter. Decided by
  the user on 2026-12-01.
- **Orphaned children** and **wildcards**: left out of v1, as described below.

## Open questions

- **Orphaned children.** Removing a `CustomObject` leaves its fields, validation rules, and list
  views in the package. Should `remove` warn about this, or offer `--include-children`? v1 does
  neither; the behavior is documented here and in the command help.
- **Wildcards** (`ApexClass:*`, or `<members>*</members>` in a manifest). Leaving them out of v1
  avoids removing a whole package by accident. Revisit if someone asks.
- **Large packages.** Every member came back on one page with 39 rows. With `rowsperlist=5000` the
  question is whether Salesforce caps the list. It hasn't been tested on a package with hundreds of
  members.
