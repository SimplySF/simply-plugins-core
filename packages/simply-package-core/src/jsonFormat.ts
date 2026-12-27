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

/** The indentation of the first indented line, or two spaces when there is none. */
function detectIndentation(text: string): string | number {
  for (const line of text.split(/\r?\n/)) {
    const match = /^([ \t]+)\S/.exec(line);
    if (match) return match[1];
  }
  return 2;
}

/**
 * Serialize `value` in the style of the JSON text it's replacing: the same indentation, line
 * endings, and trailing newline (or lack of one), so a rewrite only shows real changes in a diff.
 *
 * @param original - The file's current text.
 * @param value - What to write in its place.
 */
export function serializeLike(original: string, value: unknown): string {
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const serialized = JSON.stringify(value, null, detectIndentation(original)).replaceAll('\n', eol);
  return `${serialized}${original.endsWith('\n') ? eol : ''}`;
}
