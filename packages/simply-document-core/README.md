# @simplysf/simply-document-core

[![NPM](https://img.shields.io/npm/v/@simplysf/simply-document-core?label=@simplysf/simply-document-core)](https://npmjs.com/@simplysf/simply-document-core) [![Downloads/week](https://img.shields.io/npm/dw/@simplysf/simply-document-core.svg)](https://npmjs.com/@simplysf/simply-document-core) [![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt)

Confluence-storage-format change report and technical design document rendering, plus Markdown with Mermaid entity relationship diagrams (ERDs) of a project's data model. This is not a Salesforce CLI plugin — it's the library layer behind [`@simplysf/simply-document`](https://github.com/SimplySF/simply-plugins/tree/main/packages/simply-document)'s `sf simply document diff`/`generate` commands, published separately so it can be imported directly by anything that wants the same rendering (an editor extension, a CI job, a script) without pulling in the CLI framework.

Unlike the other internal libraries in this monorepo (`@simplysf/simply-core`, `@simplysf/simply-plugin-kit`, `@simplysf/simply-report`), this package is meant to be depended on by projects outside this repo, not only by other `simply-*` packages.

## Install

```bash
npm install @simplysf/simply-document-core
```

Requires Node.js `>=22` and either `"type": "module"` or a dynamic `import()` — this package ships ESM only.

## Primary functions

Start here. Each link goes to a worked example in the [simply-document-core guide](https://simplysf.github.io/simply-plugins-core/guides/simply-document-core/).

| You want to…                                      | Use                                                                                                                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Draw an entity relationship diagram in Mermaid    | [`buildEntityRelationshipDiagramMarkdown`](https://simplysf.github.io/simply-plugins-core/guides/simply-document-core/#entity-relationship-diagrams)    |
| Render a change report for Confluence             | [`buildChangeReportHtml`](https://simplysf.github.io/simply-plugins-core/guides/simply-document-core/#rendering-a-change-report)                        |
| Render a technical design document for Confluence | [`buildTechnicalDesignDocumentHtml`](https://simplysf.github.io/simply-plugins-core/guides/simply-document-core/#rendering-a-technical-design-document) |

## Examples

```ts
import { buildChangeReportHtml, type ChangesByComponentType } from '@simplysf/simply-document-core';

const changes: ChangesByComponentType = {
  apexClasses: [
    {
      componentName: 'AccountService',
      componentType: 'ApexClass',
      changeType: 'Added',
      changeDescription: 'New service class',
      path: 'force-app/main/default/classes/AccountService.cls',
    },
  ],
};

const html = buildChangeReportHtml(changes);
// paste the result into a Confluence page's storage-format editor
```

```ts
import { buildTechnicalDesignDocumentHtml, type TechnicalDesignDocumentData } from '@simplysf/simply-document-core';

const html = buildTechnicalDesignDocumentHtml(scannedProjectData);
```

## Entity relationship diagrams

```ts
import { buildEntityRelationshipDiagramMarkdown, type ObjectItem } from '@simplysf/simply-document-core';

const objects: ObjectItem[] = [
  {
    name: 'Invoice__c',
    customFields: [{ fullName: 'Account__c', fieldType: 'Lookup', referenceTo: 'Account', required: 'true' }],
  },
];
const { markdown, model, diagrams } = buildEntityRelationshipDiagramMarkdown(objects, {
  title: 'Billing',
  maxObjects: 40,
  hubs: ['User'],
});
// Save markdown; paste each Mermaid block into Gliffy via Create from code → Mermaid.
// model.skippedFields reports relationship fields missing referenceTo.
```

Only raw `Lookup`, `MasterDetail`, and `Hierarchy` types become edges. A relationship that would
close a cycle (such as `Plan__c.Active_Review__c` pointing back at a Master-Detail child) is listed
as an `FK` field in its object's box instead of drawn, strongest relationships kept first, so the
diagram's layout has no cycles. Relationships between the same two objects with the same cardinality
share one line labelled with all their fields. `CustomFieldItem.fieldType` preserves the raw metadata type when `type` is a display
string such as `Lookup(Account)`. Raw `type: 'Lookup'` also works. `referenceTo` accepts a string or
an array of target names. Hierarchy fields are self relationships. Standard relationships absent
from DX metadata cannot be inferred. Pass `source: 'org'` when the objects came from an org rather than a
project, so the Markdown's explanatory text says so.

The default threshold is 40 connected in-project objects (`maxObjects` never counts external
objects). Above it, splitting finds components with at least one non-hub edge, then reattaches hubs
(`User` by default). `hubs: []` disables hub removal. Non-hub objects connected only to hubs
(including external ones) share one diagram per hub, using their first hub alphabetically, so
they stay visible and are not listed as unrelated. Hub-to-hub edges appear in every diagram already
containing either endpoint, and any edge still unplaced gets a diagram of its own, so every
relationship appears somewhere. Split diagrams are marked `oversized` when their in-project object
count exceeds the threshold; heading counts include external nodes. Unrelated in-project objects appear in a separate list. All output uses ordinal
sorting for repeatable diffs, with underscores escaped outside Mermaid blocks.

## All exports

Most projects need only the [primary functions](#primary-functions). The rest are building blocks, types, and constants.

Everything below is exported from the package root. Removing or renaming an export is a breaking change; see [`src/index.ts`](src/index.ts).

| Export                                                          | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `buildChangeReportHtml(changes, customTemplateSource?)`         | Pure function: renders a Confluence-storage-format change report grouping a set of changed components by component type, for pasting into a release/change-management page.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `buildTechnicalDesignDocumentHtml(data, customTemplateSource?)` | Pure function: renders a full Confluence-storage-format technical design document from a Salesforce project's scanned metadata — objects/data model, security model, groups/queues/permissions, solution inventory, and custom code inventory.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `ChangeEntry`, `ChangesByComponentType`                         | Types for `buildChangeReportHtml`'s input.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `TechnicalDesignDocumentData`                                   | The full data model `buildTechnicalDesignDocumentHtml` renders, plus its 28 supporting item types: `ApexClassItem`, `ApexTriggerItem`, `ApprovalProcessItem`, `AuraComponentItem`, `CustomApplicationItem`, `CustomFieldItem`, `CustomLabelItem`, `CustomMetadataItem`, `DashboardItem`, `DigitalExperienceBundleItem`, `EmailTemplateItem`, `ExperienceBundleItem`, `FieldSetItem`, `FlexipageItem`, `FlowItem`, `GroupItem`, `LayoutItem`, `LightningComponentItem`, `ObjectItem`, `PermissionSetGroupItem`, `PermissionSetItem`, `QueueItem`, `RecordTypeItem`, `ReportItem`, `SharingRuleItem`, `StaticResourceItem`, `ValidationRuleItem`, `VisualforcePageItem`. |

| ERD export                                                                                                   | Description                                                                                      |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `buildEntityRelationshipModel(objects)`                                                                      | Builds sorted entities, relationship edges, and `skippedFields` from `ObjectItem[]`.             |
| `splitEntityRelationshipModel(model, options?)`                                                              | Returns `{ diagrams, unrelatedObjects }`, splitting connected clusters above the size threshold. |
| `partitionErdRelationships(relationships)`                                                                   | Returns `{ edges, fields }`: relationships to draw, and cycle-closing ones to list as fields.    |
| `renderMermaidErDiagram(diagram)`                                                                            | Renders sorted Mermaid `erDiagram` source without a code fence or trailing newline.              |
| `buildEntityRelationshipDiagramMarkdown(objects, options?)`                                                  | Returns `{ markdown, model, diagrams, unrelatedObjects }`, ready to save as Markdown.            |
| `EntityRelationshipModel`, `ErdEntity`, `ErdRelationship`, `ErdRelationshipKind`, `ErdDiagram`, `ErdOptions` | Types for graph construction, splitting, and rendering.                                          |

The two HTML rendering functions accept an optional second `customTemplateSource` argument: a caller-supplied Handlebars template string, compiled against the same `Handlebars` instance as the built-in template (so it can use the same partials/helpers — `changeTable` for the change report, `loud` and `lineBreaks` for the technical design document). `lineBreaks` escapes a value and turns each line break into `<br />`, as the built-in template does for every description.

## Issues

Please report any issues at https://github.com/SimplySF/simply-plugins-core/issues

## Contributing

This package is part of the [`@simplysf/simply`](https://github.com/SimplySF/simply-plugins-core) monorepo. See [CONTRIBUTING.md](CONTRIBUTING.md) for what's specific to this package, and the repo's [root CONTRIBUTING.md](https://github.com/SimplySF/simply-plugins-core/blob/main/CONTRIBUTING.md) for repo structure, setup, commit conventions, and how to submit a pull request. Please also read our [Code of Conduct](https://github.com/SimplySF/simply-plugins-core/blob/main/CODE_OF_CONDUCT.md).

## License

Licensed under the [Apache-2.0](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt) license.
