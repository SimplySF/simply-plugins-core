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

/**
 * Turns a configured tracker host into an origin to build URLs on: `jira.example.com` becomes
 * `https://jira.example.com`. A value that already has an `http://` or `https://` scheme is kept
 * as given, a path after the hostname (e.g. a Jira context path) is kept, and trailing slashes are
 * removed. Returns `undefined` for a blank value.
 */
export function toAlmOrigin(host: string | undefined): string | undefined {
  const trimmed = trimSlashes(host?.trim() ?? '', { leading: false });
  if (!trimmed) {
    return undefined;
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/**
 * Removes trailing (and, unless `leading` is `false`, leading) `/` characters. Scans by index
 * rather than with a `/\/+$/` regex, whose backtracking is quadratic on long runs of slashes
 * in configured values.
 */
export function trimSlashes(value: string, { leading = true }: { leading?: boolean } = {}): string {
  let start = 0;
  let end = value.length;
  if (leading) {
    while (start < end && value[start] === '/') start++;
  }
  while (end > start && value[end - 1] === '/') end--;
  return value.slice(start, end);
}
