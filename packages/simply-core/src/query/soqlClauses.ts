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

import type { Connection } from '@salesforce/core';

// Just enough SOQL reading to decide how to run a query. Not exported from the package.

/**
 * Blank out everything inside parentheses and string literals, keeping the length, so a pattern
 * matched against the result finds only the outer query's clauses, at the same offsets.
 *
 * @param soql - The query.
 * @returns The query with nested text replaced by underscores.
 */
function maskNested(soql: string): string {
  let masked = '';
  let depth = 0;
  let quoted = false;

  for (let index = 0; index < soql.length; index++) {
    const char = soql[index];
    if (quoted) {
      if (char === '\\' && index + 1 < soql.length) {
        masked += '__';
        index++;
        continue;
      }
      if (char === "'") quoted = false;
      masked += '_';
    } else if (char === "'") {
      quoted = true;
      masked += '_';
    } else if (char === '(') {
      masked += depth++ === 0 ? '(' : '_';
    } else if (char === ')') {
      masked += --depth === 0 ? ')' : '_';
    } else {
      masked += depth > 0 ? '_' : char;
    }
  }

  return masked;
}

/** What {@link readSoqlClauses} finds in a query. */
export type SoqlClauses = {
  /** Each selected item as the query spells it, such as `Owner.Name` or `toLabel(Status) label`. */
  items: string[];
  /** `FROM` up to, but not including, any `ORDER BY`, `LIMIT`, `OFFSET`, or `FOR`. */
  source: string;
  /** Selected parent fields, such as `Owner.Name`, as the query spells them. */
  parentFields: string[];
  limit?: number;
  /** Whether the query uses something Bulk API v2 rejects, so only REST can run it. */
  restOnly: boolean;
};

/**
 * Read the clauses of the outer query, ignoring subqueries and string literals.
 *
 * @param soql - The query.
 * @returns The clauses, or `undefined` if the query has no top-level `FROM`.
 */
export function readSoqlClauses(soql: string): SoqlClauses | undefined {
  const masked = maskNested(soql);
  const fromIndex = masked.search(/\bFROM\b/i);
  if (fromIndex === -1) {
    return undefined;
  }

  const selectLength = /^\s*SELECT\s/i.exec(masked)?.[0].length ?? 0;
  const items: string[] = [];
  const selected: string[] = [];
  let start = selectLength;
  // Masking keeps every character's position, so the pieces line up with the original text.
  for (const item of masked.slice(selectLength, fromIndex).split(',')) {
    items.push(soql.slice(start, start + item.length).trim());
    selected.push(item.trim());
    start += item.length + 1;
  }
  const rest = masked.slice(fromIndex);
  const end = rest.search(/\b(?:ORDER\s+BY|LIMIT\s+\d+|OFFSET\s+\d+|FOR\s+(?:VIEW|REFERENCE|UPDATE))\b/i);
  const limit = /\bLIMIT\s+(\d+)\b/i.exec(rest)?.[1];

  return {
    items,
    source: soql.slice(fromIndex, end === -1 ? undefined : fromIndex + end).trim(),
    parentFields: selected.filter((item) => /^\w+(?:\.\w+)+$/.test(item)),
    limit: limit === undefined ? undefined : Number(limit),
    restOnly:
      /\b(?:GROUP\s+BY|OFFSET\s+\d+)\b/i.test(rest) ||
      selected.some((item) => /^(?:\(|TYPEOF\b|(?:COUNT|COUNT_DISTINCT|SUM|AVG|MIN|MAX)\s*\()/i.test(item)),
  };
}

/**
 * Count a query's rows to decide whether REST should run it.
 *
 * @param connection - The org connection.
 * @param clauses - The query's clauses.
 * @param threshold - The most rows to read over REST.
 * @param scanAll - Whether to count archived and deleted records too.
 * @returns Whether the result is at or under the threshold.
 */
export async function fitsInRest(
  connection: Connection,
  clauses: SoqlClauses,
  threshold: number,
  scanAll: boolean | undefined,
): Promise<boolean> {
  // COUNT() doesn't accept a field list, ORDER BY, LIMIT, or OFFSET, so only the source is kept.
  const { totalSize } = await connection.query(`SELECT COUNT() ${clauses.source}`, { scanAll });
  return Math.min(totalSize, clauses.limit ?? Infinity) <= threshold;
}
