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

import { describe, expect, it } from 'vitest';
import { escapeString, filterCondition, isoDate } from '../../src/soql/values.js';
import { parseBooleanFilter, renderBooleanFilter } from '../../src/soql/booleanFilter.js';
import { intervalLiterals, KNOWN_INTERVALS } from '../../src/soql/intervals.js';

const condition = (...args: Parameters<typeof filterCondition>): string => {
  const result = filterCondition(...args);
  if ('gap' in result) throw new Error(`gap: ${result.reason}`);
  return result.condition;
};

describe('filterCondition', () => {
  it('turns comma-separated values into IN and NOT IN', () => {
    expect(condition('StageName', 'picklist', 'equals', 'A,B')).toBe("StageName IN ('A', 'B')");
    expect(condition('StageName', 'picklist', 'notEqual', 'A, B')).toBe("StageName NOT IN ('A', 'B')");
    expect(condition('StageName', 'picklist', 'equals', 'A')).toBe("StageName = 'A'");
  });

  it('compares with null for an empty value', () => {
    expect(condition('Name', 'string', 'equals', '')).toBe('Name = null');
    expect(condition('Name', 'string', 'notEqual', undefined)).toBe('Name != null');
  });

  it('writes each value by its field type', () => {
    expect(condition('Amount', 'currency', 'greaterThan', '1000.5')).toBe('Amount > 1000.5');
    expect(condition('IsClosed', 'boolean', 'equals', '1')).toBe('IsClosed = TRUE');
    expect(condition('IsClosed', 'boolean', 'equals', 'false')).toBe('IsClosed = FALSE');
    expect(condition('CloseDate', 'date', 'equals', '1/5/2026')).toBe('CloseDate = 2026-01-05');
    expect(condition('CloseDate', 'date', 'greaterThan', 'LAST_N_DAYS:30')).toBe('CloseDate > LAST_N_DAYS:30');
    expect(condition('CreatedDate', 'datetime', 'equals', '1/5/2026')).toBe('DAY_ONLY(CreatedDate) = 2026-01-05');
    expect(condition('Custom__c', undefined, 'equals', '42')).toBe("Custom__c = '42'");
  });

  it('writes date literals with OR rather than IN', () => {
    expect(condition('CloseDate', 'date', 'equals', 'THIS_MONTH,LAST_MONTH')).toBe(
      '(CloseDate = THIS_MONTH OR CloseDate = LAST_MONTH)',
    );
    expect(condition('CloseDate', 'date', 'notEqual', '1/1/2026,1/2/2026')).toBe(
      'CloseDate NOT IN (2026-01-01, 2026-01-02)',
    );
  });

  it('converts a midnight datetime only where it means a whole day', () => {
    expect(condition('CreatedDate', 'datetime', 'greaterOrEqual', '1/15/2026 12:00 AM')).toBe(
      'DAY_ONLY(CreatedDate) >= 2026-01-15',
    );
    expect(condition('CreatedDate', 'datetime', 'lessThan', '1/15/2026 12:00 AM')).toBe(
      'DAY_ONLY(CreatedDate) < 2026-01-15',
    );
    expect(filterCondition('CreatedDate', 'datetime', 'greaterThan', '1/15/2026 12:00 AM')).toMatchObject({
      gap: 'value',
    });
    expect(filterCondition('CreatedDate', 'datetime', 'greaterOrEqual', '1/15/2026 2:00 AM')).toMatchObject({
      gap: 'value',
    });
  });

  it('escapes text, and LIKE wildcards inside LIKE', () => {
    expect(condition('Name', 'string', 'equals', "O'Brien\\")).toBe("Name = 'O\\'Brien\\\\'");
    expect(condition('Name', 'string', 'contains', '50%_off')).toBe("Name LIKE '%50\\%\\_off%'");
    // A backslash before a wildcard: both are escaped once each, so the wildcard stays literal.
    expect(condition('Name', 'string', 'contains', "a\\%b'")).toBe("Name LIKE '%a\\\\\\%b\\'%'");
    expect(condition('Name', 'string', 'startsWith', 'A,B')).toBe("(Name LIKE 'A%' OR Name LIKE 'B%')");
    expect(condition('Name', 'string', 'notContain', 'x,y')).toBe("((NOT Name LIKE '%x%') AND (NOT Name LIKE '%y%'))");
  });

  it('uses INCLUDES and EXCLUDES for multi-select picklists', () => {
    expect(condition('Tags__c', 'multipicklist', 'includes', 'a,b')).toBe("Tags__c INCLUDES ('a', 'b')");
    expect(condition('Tags__c', 'multipicklist', 'excludes', 'a')).toBe("Tags__c EXCLUDES ('a')");
  });

  it('reports what it cannot convert', () => {
    expect(filterCondition('Amount', 'currency', 'greaterThan', '1,2')).toMatchObject({ gap: 'operator' });
    expect(filterCondition('Amount', 'currency', 'greaterThan', 'lots')).toMatchObject({ gap: 'value' });
    expect(filterCondition('IsClosed', 'boolean', 'equals', 'maybe')).toMatchObject({ gap: 'value' });
    expect(filterCondition('Location__c', 'location', 'within', '5')).toMatchObject({ gap: 'operator' });
    expect(filterCondition('Name', 'string', 'contains', '')).toMatchObject({ gap: 'value' });
  });
});

describe('isoDate and escapeString', () => {
  it('reads both date forms', () => {
    expect(isoDate('12/31/2026')).toBe('2026-12-31');
    expect(isoDate('2026-12-31')).toBe('2026-12-31');
    expect(isoDate('31.12.2026')).toBeUndefined();
  });

  it('refuses dates that do not exist', () => {
    expect(isoDate('15/01/2026')).toBeUndefined();
    expect(isoDate('2/30/2026')).toBeUndefined();
    expect(isoDate('2026-13-01')).toBeUndefined();
    expect(isoDate('2/29/2028')).toBe('2028-02-29');
  });

  it('escapes backslashes before quotes', () => {
    expect(escapeString("a\\'b")).toBe("a\\\\\\'b");
  });
});

describe('filter logic', () => {
  it('parses, and knows when it only ANDs', () => {
    expect(parseBooleanFilter('1 AND (2 AND 3)')).toMatchObject({ pureAnd: true, numbers: new Set([1, 2, 3]) });
    expect(parseBooleanFilter('1 and (2 or not 3)')?.pureAnd).toBe(false);
  });

  it('refuses anything else, and unbalanced parentheses', () => {
    expect(parseBooleanFilter('1 XOR 2')).toBeUndefined();
    expect(parseBooleanFilter('(1 AND 2')).toBeUndefined();
    expect(parseBooleanFilter('1 AND 2)')).toBeUndefined();
  });

  it('renders conditions in parentheses, leaving their contents alone', () => {
    const parsed = parseBooleanFilter('1 OR (NOT 2)');
    expect(
      parsed &&
        renderBooleanFilter(
          parsed,
          new Map([
            [1, "Name = '( x )'"],
            [2, 'Amount > 5'],
          ]),
        ),
    ).toBe("(Name = '( x )') OR (NOT (Amount > 5))");
  });
});

describe('intervals', () => {
  it('maps every relative interval the Analytics API offers, combined ranges as two literals', () => {
    expect(KNOWN_INTERVALS).toHaveLength(49);
    expect(intervalLiterals('INTERVAL_CURRENT')).toEqual(['THIS_FISCAL_QUARTER']);
    expect(intervalLiterals('interval_prevcur2fy')).toEqual(['LAST_N_FISCAL_YEARS:2', 'THIS_FISCAL_YEAR']);
    expect(intervalLiterals('INTERVAL_CUSTOM')).toBeUndefined();
  });
});
