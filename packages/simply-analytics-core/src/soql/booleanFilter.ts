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

type Token =
  { kind: 'number'; value: number } | { kind: 'op'; value: 'AND' | 'OR' | 'NOT' } | { kind: 'paren'; value: '(' | ')' };

export type ParsedLogic = {
  tokens: Token[];
  /** Whether the logic only ever ANDs conditions together. */
  pureAnd: boolean;
  /** The condition numbers it uses. */
  numbers: Set<number>;
};

/**
 * Tokenizes report filter logic such as `1 AND (2 OR NOT 3)`.
 *
 * @returns `undefined` if it contains anything else, or doesn't balance its parentheses.
 */
export function parseBooleanFilter(logic: string): ParsedLogic | undefined {
  const tokens: Token[] = [];
  const pattern = /\s*(\d+|AND|OR|NOT|\(|\))\s*/giy;
  let depth = 0;
  let index = 0;
  while (index < logic.length) {
    pattern.lastIndex = index;
    const match = pattern.exec(logic);
    if (!match) {
      if (logic.slice(index).trim() === '') break;
      return undefined;
    }
    index = pattern.lastIndex;
    const text = match[1].toUpperCase();
    if (/^\d+$/.test(text)) tokens.push({ kind: 'number', value: Number(text) });
    else if (text === '(' || text === ')') {
      depth += text === '(' ? 1 : -1;
      if (depth < 0) return undefined;
      tokens.push({ kind: 'paren', value: text });
    } else tokens.push({ kind: 'op', value: text as 'AND' | 'OR' | 'NOT' });
  }
  if (depth !== 0 || tokens.length === 0) return undefined;
  return {
    tokens,
    pureAnd: tokens.every((token) => token.kind !== 'op' || token.value === 'AND'),
    numbers: new Set(tokens.flatMap((token) => (token.kind === 'number' ? [token.value] : []))),
  };
}

/** Writes the logic out with each number replaced by its condition, in parentheses. */
export function renderBooleanFilter(parsed: ParsedLogic, conditions: Map<number, string>): string {
  let out = '';
  let previous: Token | undefined;
  for (const token of parsed.tokens) {
    const text = token.kind === 'number' ? `(${conditions.get(token.value) ?? ''})` : token.value;
    // A space between tokens, except just inside parentheses.
    const tight =
      !previous ||
      (previous.kind === 'paren' && previous.value === '(') ||
      (token.kind === 'paren' && token.value === ')');
    out += tight ? text : ` ${text}`;
    previous = token;
  }
  return out;
}
