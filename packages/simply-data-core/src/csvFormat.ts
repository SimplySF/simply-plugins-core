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

// The CSV reader lives in simply-core. It's re-exported so imports from this package keep working.
export {
  COLUMN_DELIMITERS,
  readCsvRecords,
  type ColumnDelimiter,
  type CsvReadOptions,
  type CsvRecord,
} from '@simplysf/simply-core';

/** A line ending for written CSV, by the name the Bulk APIs use. */
export type LineEnding = 'LF' | 'CRLF';
