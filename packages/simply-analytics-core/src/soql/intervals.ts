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

// Each `timeFrameFilter.interval` and the SOQL date literals that cover the same range. A range
// SOQL has no single literal for, such as "current and previous FY", is the OR of two.
//
// The pairs come from setting each `standardDateFilter.durationValue` the Analytics API offers on a
// report, and reading back the interval the Metadata API stores for it.
const INTERVALS: Record<string, string[]> = {
  INTERVAL_CURFY: ['THIS_FISCAL_YEAR'],
  INTERVAL_PREVFY: ['LAST_FISCAL_YEAR'],
  INTERVAL_PREV2FY: ['LAST_N_FISCAL_YEARS:2'],
  INTERVAL_AGO2FY: ['N_FISCAL_YEARS_AGO:2'],
  INTERVAL_NEXTFY: ['NEXT_FISCAL_YEAR'],
  INTERVAL_PREVCURFY: ['LAST_FISCAL_YEAR', 'THIS_FISCAL_YEAR'],
  INTERVAL_PREVCUR2FY: ['LAST_N_FISCAL_YEARS:2', 'THIS_FISCAL_YEAR'],
  INTERVAL_CURNEXTFY: ['THIS_FISCAL_YEAR', 'NEXT_FISCAL_YEAR'],
  INTERVAL_CURRENT: ['THIS_FISCAL_QUARTER'],
  INTERVAL_CURNEXT1: ['THIS_FISCAL_QUARTER', 'NEXT_FISCAL_QUARTER'],
  INTERVAL_CURPREV1: ['LAST_FISCAL_QUARTER', 'THIS_FISCAL_QUARTER'],
  INTERVAL_NEXT1: ['NEXT_FISCAL_QUARTER'],
  INTERVAL_PREV1: ['LAST_FISCAL_QUARTER'],
  INTERVAL_CURNEXT3: ['THIS_FISCAL_QUARTER', 'NEXT_N_FISCAL_QUARTERS:3'],
  INTERVAL_CURY: ['THIS_YEAR'],
  INTERVAL_PREVY: ['LAST_YEAR'],
  INTERVAL_PREV2Y: ['LAST_N_YEARS:2'],
  INTERVAL_AGO2Y: ['N_YEARS_AGO:2'],
  INTERVAL_NEXTY: ['NEXT_YEAR'],
  INTERVAL_PREVCURY: ['LAST_YEAR', 'THIS_YEAR'],
  INTERVAL_PREVCUR2Y: ['LAST_N_YEARS:2', 'THIS_YEAR'],
  INTERVAL_CURNEXTY: ['THIS_YEAR', 'NEXT_YEAR'],
  INTERVAL_CURRENTQ: ['THIS_QUARTER'],
  INTERVAL_CURNEXTQ: ['THIS_QUARTER', 'NEXT_QUARTER'],
  INTERVAL_CURPREVQ: ['LAST_QUARTER', 'THIS_QUARTER'],
  INTERVAL_NEXTQ: ['NEXT_QUARTER'],
  INTERVAL_PREVQ: ['LAST_QUARTER'],
  INTERVAL_CURNEXT3Q: ['THIS_QUARTER', 'NEXT_N_QUARTERS:3'],
  INTERVAL_LASTMONTH: ['LAST_MONTH'],
  INTERVAL_THISMONTH: ['THIS_MONTH'],
  INTERVAL_NEXTMONTH: ['NEXT_MONTH'],
  INTERVAL_LASTTHISMONTH: ['LAST_MONTH', 'THIS_MONTH'],
  INTERVAL_THISNEXTMONTH: ['THIS_MONTH', 'NEXT_MONTH'],
  INTERVAL_LASTWEEK: ['LAST_WEEK'],
  INTERVAL_THISWEEK: ['THIS_WEEK'],
  INTERVAL_NEXTWEEK: ['NEXT_WEEK'],
  INTERVAL_YESTERDAY: ['YESTERDAY'],
  INTERVAL_TODAY: ['TODAY'],
  INTERVAL_TOMORROW: ['TOMORROW'],
  INTERVAL_LAST7: ['LAST_N_DAYS:7'],
  INTERVAL_LAST30: ['LAST_N_DAYS:30'],
  INTERVAL_LAST60: ['LAST_N_DAYS:60'],
  INTERVAL_LAST90: ['LAST_N_DAYS:90'],
  INTERVAL_LAST120: ['LAST_N_DAYS:120'],
  INTERVAL_NEXT7: ['NEXT_N_DAYS:7'],
  INTERVAL_NEXT30: ['NEXT_N_DAYS:30'],
  INTERVAL_NEXT60: ['NEXT_N_DAYS:60'],
  INTERVAL_NEXT90: ['NEXT_N_DAYS:90'],
  INTERVAL_NEXT120: ['NEXT_N_DAYS:120'],
};

/** The SOQL date literals for a relative interval, or `undefined` for one this doesn't know. */
export const intervalLiterals = (interval: string): string[] | undefined => INTERVALS[interval.toUpperCase()];

/** Every interval {@link intervalLiterals} knows. */
export const KNOWN_INTERVALS: readonly string[] = Object.keys(INTERVALS);
