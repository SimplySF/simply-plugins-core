# 0076 — `simply document erd`: cycle-free layout

**Status:** Implemented (core); plugin pending
**Package:** `packages/simply-document-core`
**Date:** 2026-12-11

Amends [0056](0056-document-erd.md).

## Problem

Real data models produce tangled diagrams even well under `--max-objects`. A common Salesforce
pattern is a parent that also looks up to specific children. For example, `EPM_Performance_Plan__c`
is the Master-Detail parent of `EPM_Performance_Review__c`, and also has six lookups to particular
reviews (`Active_Review__c`, `Final_Review__c`, `Midcycle_Review__c`, ...) for rollups, UI, and
quick SOQL.

0056 draws every relationship with its referenced object on the left, so those six lookups render as
`EPM_Performance_Review__c |o..o{ EPM_Performance_Plan__c`. That's the opposite direction from the
Master-Detail. Mermaid lays ER diagrams out with Dagre, which ranks nodes in layers by edge direction.
Edges in both directions form cycles. Dagre has to reverse some of them and route them back up through
the layers, and the result is the tangle.

A second, smaller source of clutter: several fields between the same two objects (four lookups from a
plan to `User`) draw four nearly identical lines.

## Decision

Change only how `renderMermaidErDiagram` draws a diagram. The model, splitting, and counts are
unchanged.

1. **Fields for cycle-closing relationships.** A relationship that would close a cycle is listed as
   an `FK` attribute in its object's box instead of drawn as a line. The diagram still shows every
   field, but the lines form no cycles.
2. **One line per pair and cardinality.** Relationships with the same parent, child, and cardinality
   share one line, labelled with their fields comma-separated.

The cycle-breaking logic is exported as `partitionErdRelationships(relationships)`, returning
`{ edges, fields }`, so other output workflows can reuse it.

## Behavior

**Which relationships become fields.** Within each diagram (after splitting), take relationships
strongest first: Master-Detail, then required Lookup, then optional Lookup and Hierarchy, each tier
in the usual sorted order (parent, child, field). Draw a relationship unless its parent is already
reachable from its child through the relationships drawn so far, in which case list it as a field.
Self-relationships (Hierarchy fields, self-lookups) are always drawn: Dagre ignores self-loops when
ranking, so they cause no tangle.

So the Master-Detail spine of a model is always drawn, and the lookups that point back up it become
fields. Between two optional lookups pointing at each other, the one that sorts later becomes the
field. The rule is deterministic, so the output stays diffable.

A field's target object is always still in the diagram, since it closed a cycle through drawn lines.

**Rendering.** Lines come first, sorted as before, then one attribute block per object that owns
fields, sorted by object then field. The attribute type is the field's relationship kind and the
comment is the target object:

```mermaid
erDiagram
  EPM_Performance_Plan__c ||--o{ EPM_Performance_Review__c : "Plan__c"
  User |o..o{ EPM_Performance_Plan__c : "Owner__c, Rater__c"
  EPM_Performance_Plan__c {
    Lookup Active_Review__c FK "EPM_Performance_Review__c"
    Lookup Final_Review__c FK "EPM_Performance_Review__c"
  }
```

Merged lines combine fields only when the cardinality matches. A required and an optional lookup
between the same pair stay two lines, because the line's ends show the cardinality.

**Markdown.** When any diagram in the file lists fields, the intro paragraph gets one more sentence:
"Lookups that point back up the hierarchy are listed as FK fields in their object instead of drawn."
Heading counts still count every relationship, drawn or listed, so the `relationshipCount` the CLI
reports doesn't change.

## Alternatives considered

- **Hand-assigned domain tiers** (identity, then setup, then core records, then transactions), as
  suggested in the review that prompted this doc. They come from knowing one particular model, and
  the command can't infer them. Mermaid has no rank constraints to express them either.
- **Emit lines in topological order instead of alphabetically.** Dagre's ranks come from edge
  direction, not input order. Order only seeds the within-layer ordering, so the gain is marginal,
  and alphabetical order is easier to read and diff. Not done.
- **Drop the cycle-closing relationships.** Simplest, but the diagram then claims to be the data
  model while leaving fields out.
- **Draw them dashed or styled.** Mermaid ER has no per-edge style beyond identifying (`--`) and
  non-identifying (`..`), which already mean Master-Detail and Lookup here.
- **Demote every optional lookup, or every lookup to a hub, to a field.** Loses structure that does
  lay out fine. Only cycles cause the layout problem, so only they are moved.
- **Put fields in the model and splitting.** Splitting is about which objects belong together, and a
  back-pointer is real evidence that they do. Deciding at render time keeps splitting unchanged.

## Implementation plan

1. `entityRelationshipDiagram.ts`: add `partitionErdRelationships`. Make `renderMermaidErDiagram` use
   it, merge lines, and emit attribute blocks. Add the conditional intro sentence in
   `buildEntityRelationshipDiagramMarkdown`.
2. Export `partitionErdRelationships` from `index.ts`.
3. Update the package README, the docs-site guide, and 0056's notes.
4. `simply-plugins`: the `simply document erd` message says "without field attributes". Update that
   wording and bump the `simply-document-core` range after release. Its tests use
   `relationshipCount` and `toContain` on lines with single fields, so they still pass.

## Testing

- A plan/review fixture: the Master-Detail line is drawn, back-pointer lookups appear as fields in the
  plan's box, two optional `User` lookups merge into one line, and a required one stays separate. The
  intro sentence is present, and the heading count includes the fields.
- A three-object lookup cycle with a self-lookup: the self-lookup is drawn, the last sorted lookup
  becomes the field, and input order doesn't matter. Making one lookup required moves the cut to an
  optional one.
- A model with no cycles: no intro sentence, and the existing render and Markdown snapshots are
  unchanged.
- Rendered output parsed with `mermaid.parse` (Mermaid 11) during development, including the
  attribute blocks.

## Open questions

- **Gliffy.** It's unconfirmed whether Gliffy's Mermaid import keeps ER attribute blocks; 0056's
  manual Gliffy check is still unrecorded. If Gliffy rejects them, add a flag to drop the blocks for
  Gliffy output, rather than going back to drawing cycles.
- **Required lookups as fields.** The attribute type says `Lookup` whether or not the field is
  required. Add `required` to the comment if anyone misses it.
