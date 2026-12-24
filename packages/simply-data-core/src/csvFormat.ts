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

import fs from 'node:fs';
import { pipeline } from 'node:stream';
import { parse } from 'csv-parse';

/**
 * The column delimiters Salesforce's Bulk APIs (and `sf data export/import bulk`) name, mapped to
 * the character each stands for.
 */
export const COLUMN_DELIMITERS = {
  BACKQUOTE: '`',
  CARET: '^',
  COMMA: ',',
  PIPE: '|',
  SEMICOLON: ';',
  TAB: '\t',
} as const;

/** A column delimiter, by the name the Bulk APIs use. */
export type ColumnDelimiter = keyof typeof COLUMN_DELIMITERS;

/** A line ending for written CSV, by the name the Bulk APIs use. */
export type LineEnding = 'LF' | 'CRLF';

/** One CSV row, keyed by its header. Every value is a string, as parsed. */
export type CsvRecord = Record<string, string>;

export type CsvReadOptions = {
  /** Defaults to `COMMA`. Line endings are detected, so there is no option for them. */
  columnDelimiter?: ColumnDelimiter;
};

/**
 * Stream a CSV file's rows as records keyed by the header row.
 *
 * A byte-order mark is stripped, so files saved by Excel read the same as any other.
 *
 * @param filePath - The CSV to read.
 * @param options - The column delimiter, if not a comma.
 * @returns The rows, read lazily.
 */
export function readCsvRecords(filePath: string, options: CsvReadOptions = {}): AsyncIterable<CsvRecord> {
  // pipeline(), not pipe(), so a file that can't be read reaches the caller's loop as an error.
  return pipeline(
    fs.createReadStream(filePath),
    parse({ bom: true, columns: true, delimiter: COLUMN_DELIMITERS[options.columnDelimiter ?? 'COMMA'] }),
    () => undefined,
  );
}
