# 0070 — Canceled cards for the notify commands

**Status:** In progress
**Package:** `packages/simply-cicd-core` (`src/notify/`). Consumed by `simply-plugins`'
`simply-cicd` (`notify build`, `notify happy-soup`, `notify project`).
**Date:** 2026-12-02

## Problem

A canceled happy-soup deploy job is reported to Teams as a success. `happySoupNotifyAfterScript`
decides with `failed = ciJobStatus === 'failed'`, so every other status, `canceled` included, gets
the green "Completed Stage" card (or "Happy Soup Deployment Completed" with
`--notify-on-completion`), and the command looks up the upgraded packages' stories as if the deploy
had gone through. A channel that trusts the card thinks the environment was deployed when it wasn't.

`sendBuildNotification` and `projectNotifyAfterScript` don't misreport a canceled job, but they say
nothing at all about it, so the channel can't tell a canceled pipeline from one that never started
or one whose notify job didn't run.

GitLab runs `after_script` for a canceled job (since 17.0) with `CI_JOB_STATUS=canceled`, which is
what the documented pipelines pass to `--ci-job-status`. GitHub Actions spells the same results
`failure` and `cancelled`; today `failure` also gets happy-soup's success card.

## Decision

1. Add `normalizeCiJobStatus(status)` in `src/notify/jobStatus.ts`, and decide every card from its
   result rather than from raw string comparisons.
2. Add a canceled card to each of the three notifications: `build-canceled-notification`,
   `project-canceled-notification`, `happy-soup-canceled-notification`, and
   `happy-soup-final-canceled-notification`.
3. Happy-soup sends its success card only for a success, and stops looking up stories for anything
   else.

Decided by the user on 2026-12-02: a canceled job gets a canceled card in all three commands, not
silence.

## Behavior

### Status normalization

| `ciJobStatus` (trimmed, any case) | Normalized            |
| --------------------------------- | --------------------- |
| `success`                         | `success`             |
| `failed`, `failure`               | `failed`              |
| `canceled`, `cancelled`           | `canceled`            |
| anything else                     | `undefined` (unknown) |
| unset or empty                    | `undefined` (unset)   |

`failure` and `cancelled` are GitHub Actions' `job.status` values. Accepting them costs nothing and
stops a GitHub pipeline from getting the wrong card.

### Cards by command

| Normalized status | `build`                                  | `project` (after-script)                                    | `happy-soup` (after-script)                   |
| ----------------- | ---------------------------------------- | ----------------------------------------------------------- | --------------------------------------------- |
| `success`         | package version card, if one was created | success card on `post-destructive`; nothing on other stages | success card, with upgraded packages' stories |
| `failed`          | failure card                             | failure card                                                | failure card                                  |
| `canceled`        | **canceled card** (new)                  | **canceled card** (new)                                     | **canceled card** (new), no story lookup      |
| unknown           | nothing, logged                          | nothing, logged                                             | **nothing, logged** (was: success card)       |
| unset             | nothing, logged                          | nothing, logged                                             | success card (unchanged)                      |

With `--notify-on-completion`, happy-soup uses the `final` variant of each card, as it already does
for success and failure.

**Unset status in happy-soup stays a success.** GitLab only defines `CI_JOB_STATUS` in
`after_script`. A pipeline that calls `notify happy-soup --after-script` as the last line of
`script`, without `--ci-job-status`, only gets there when every earlier line succeeded, so success
is the right reading, and changing it would silently stop those notifications. A status that is set
but not recognized is different: it means the caller passed something this code can't interpret,
and guessing success is exactly the bug being fixed.

`projectNotifyBeforeScript` already skips a canceled job. It now uses the normalized status, so
`cancelled` is skipped too.

### The canceled cards

Each mirrors its failure card's layout and fields, with a dark amber header (`#9a5b00`, white text at
a contrast ratio above 4.5:1), so a canceled card can't be mistaken for either red or green at a
glance:

| Template                                 | Header                                  |
| ---------------------------------------- | --------------------------------------- |
| `build-canceled-notification`            | `{{projectTitle}}: Canceled Build`      |
| `project-canceled-notification`          | `{{projectTitle}}: Canceled Deployment` |
| `happy-soup-canceled-notification`       | `Canceled Stage: {{stage}}`             |
| `happy-soup-final-canceled-notification` | `Happy Soup Deployment Canceled`        |

The webhook payload's `jobStatus` keeps the raw value the caller passed, as before.

## Alternatives considered

- **Send nothing for a canceled job** (what `build` and `project` do today). It fixes the false
  success, but the channel can't tell a canceled run from a missing notification. The user chose
  the canceled card.
- **Treat an unset happy-soup status as unknown too.** Stricter, but it breaks the pipelines that
  call the after-script from `script` with no status (above).
- **Reuse the failure card with a "canceled" label.** One template fewer per command, but a red card
  for a run someone stopped on purpose trains people to ignore red cards.
- **Normalize in the plugin instead of the library.** The library is what `simply-sf-mcp` and any
  other consumer call, and the bug is in the library's decision, so the fix belongs there.

## Implementation plan

1. `src/notify/jobStatus.ts`: `CiJobStatus` and `normalizeCiJobStatus`; export from the index.
2. `src/notify/templates.ts`: the four canceled templates.
3. `buildNotification.ts`, `projectNotification.ts`, `happySoupNotification.ts`: decide from the
   normalized status, and add the canceled branch.
4. Tests, README, and the `simply-cicd-core` site guide.
5. In `simply-plugins`: bump `@simplysf/simply-cicd-core`, update the three commands' messages
   (`--ci-job-status` and the card lists), regenerate the README and site reference, and add a
   design doc there pointing here.

## Testing

- `normalizeCiJobStatus`: each row of the table, including case and whitespace.
- `build`: a canceled card for `canceled` and `cancelled`, with no package-version lookup; a failure
  card for `failure`; nothing for an unknown status.
- `project`: a canceled card for `canceled` on any stage; before-script skips `cancelled`.
- `happy-soup`: a canceled card and no `loadProgress` call for `canceled`; the final canceled card
  with `notifyOnCompletion`; the failure card for `failure`; nothing for an unknown status; the
  success card for an unset status.

## Open questions

- A canceled job in the middle of a `--notify-on-completion` happy-soup pipeline usually stops the
  pipeline before the final job runs, so no card is sent at all. Fixing that needs the final job to
  run on cancel (`when: always`), which is pipeline configuration, not this library. Worth a note
  in the Teams notifications guide.
