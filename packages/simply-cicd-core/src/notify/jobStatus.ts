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

/** A CI job's result, as the notify cards distinguish it. */
export type CiJobStatus = 'success' | 'failed' | 'canceled';

const STATUS_ALIASES: Record<string, CiJobStatus> = {
  success: 'success',
  failed: 'failed',
  // GitHub Actions' `job.status` spellings.
  failure: 'failed',
  canceled: 'canceled',
  cancelled: 'canceled',
};

/**
 * Maps a CI job status, as GitLab's `CI_JOB_STATUS` or GitHub Actions' `job.status` reports it, to
 * the result the notify cards are chosen by. Case and surrounding whitespace are ignored.
 *
 * @param status - The raw status, e.g. `success`, `failed`, `canceled`, `failure`, `cancelled`.
 * @returns The normalized status, or `undefined` when `status` is unset, empty, or not recognized.
 * Callers that need to tell those apart check `status` themselves.
 */
export function normalizeCiJobStatus(status: string | undefined): CiJobStatus | undefined {
  const key = status?.trim().toLowerCase();
  return key ? STATUS_ALIASES[key] : undefined;
}
