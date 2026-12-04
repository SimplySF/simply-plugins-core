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
 * Escape a value for use inside a single-quoted SOQL string literal: backslashes and single quotes.
 *
 * The caller still writes the surrounding quotes. The `LIKE` wildcards `%` and `_` are left alone,
 * so for a literal `LIKE` match, escape them afterwards:
 * `escapeSoqlLiteral(term).replaceAll('%', '\\%').replaceAll('_', '\\_')`.
 *
 * @param value - The raw value.
 * @returns The value, safe to place between single quotes in a SOQL statement.
 */
export function escapeSoqlLiteral(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
}
