# 0087 — ERD wording for objects read from an org

**Status:** Implemented (core); plugin pending
**Package:** `packages/simply-document-core`
**Date:** 2026-12-26

## Problem

`simply document erd` is gaining `--target-org`, designed in `simply-plugins`'
[0082](https://github.com/SimplySF/simply-plugins/blob/main/docs/design/0082-document-org-source.md). The
Markdown this package writes says that standard relationships "aren't in DX source" and lists objects
"not in this project". Neither is true when the objects came from an org.

## Decision

`ErdOptions` gains an optional `source: 'project' | 'org'`, default `project`. It changes only those two
sentences:

| `source`  | Standard relationships                 | Undocumented parents              |
| --------- | -------------------------------------- | --------------------------------- |
| `project` | `aren't in DX source and aren't shown` | `Referenced, not in this project` |
| `org`     | `aren't shown`                         | `Referenced, not documented here` |

Existing callers see no change. The graph, splitting and Mermaid output are the same for both.

## Alternatives considered

- **Neutral wording for both.** It would need no option, but it changes every committed diagram file and
  loses the reason a project's standard relationships are missing. Rejected.
- **Let the caller replace strings in the Markdown.** The CLI would depend on this package's exact
  sentences. Rejected.
- **Retrieve from the org in this package.** It depends only on `handlebars`, and the scanner that reads
  the retrieved files lives in the plugin. Rejected in `simply-plugins`' 0082.

## Testing

One test compares both outputs for the same objects: only the two sentences differ, and `project` equals
the default.
