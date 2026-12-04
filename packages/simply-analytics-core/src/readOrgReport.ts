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

import { SfError, type Connection } from '@salesforce/core';
import { reportFromMetadata } from './parse.js';
import type { ReportDefinition } from './model.js';

const REPORT_ID = /^00O[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/;

/** Whether `value` looks like a report ID (`00O`, 15 or 18 characters). */
export const isReportId = (value: string): boolean => REPORT_ID.test(value);

const escapeSoql = (value: string): string => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

function notFound(what: string, hint?: string): SfError {
  return new SfError(`Report ${what} wasn't found.`, 'ReportNotFound', hint ? [hint] : undefined);
}

const PERSONAL_FOLDER_HINT =
  "It's in a personal folder, which the Metadata API can't read. Save it to a shared folder and try again.";

/** Turns a report ID into its `<FolderDeveloperName>/<ReportDeveloperName>` full name. */
async function fullNameForId(connection: Connection, id: string): Promise<string> {
  const report = (
    await connection.query<{ DeveloperName: string; OwnerId: string }>(
      `SELECT DeveloperName, OwnerId FROM Report WHERE Id = '${escapeSoql(id)}'`,
    )
  ).records[0];
  if (!report) throw notFound(id);
  const owner = report.OwnerId;
  // A report's owner is its folder: a user ID for a personal folder, the org ID for the unfiled
  // public reports folder.
  if (owner.startsWith('005')) throw notFound(id, PERSONAL_FOLDER_HINT);
  if (owner.startsWith('00D')) return `unfiled$public/${report.DeveloperName}`;
  const folder = (
    await connection.query<{ DeveloperName: string | null }>(
      `SELECT DeveloperName FROM Folder WHERE Id = '${escapeSoql(owner)}'`,
    )
  ).records[0];
  if (!folder?.DeveloperName) throw notFound(id, PERSONAL_FOLDER_HINT);
  return `${folder.DeveloperName}/${report.DeveloperName}`;
}

/**
 * Reads a report from an org through the Metadata API, by ID (`00O…`) or by full name
 * (`<FolderDeveloperName>/<ReportDeveloperName>`).
 *
 * @throws {SfError} `ReportNotFound` if there's no such report, or it's in a personal folder.
 * @throws {SfError} `InvalidReportName` if the name is neither an ID nor a full name.
 */
export async function readOrgReport(connection: Connection, idOrFullName: string): Promise<ReportDefinition> {
  const value = idOrFullName.trim();
  let fullName: string;
  if (isReportId(value)) {
    fullName = await fullNameForId(connection, value);
  } else if (/^[^/]+\/[^/]+$/.test(value)) {
    fullName = value;
  } else {
    throw new SfError(`"${value}" isn't a report ID or full name.`, 'InvalidReportName', [
      'Pass the report ID (00O…) or <FolderDeveloperName>/<ReportDeveloperName>.',
    ]);
  }
  const raw = (await connection.metadata.read('Report', fullName)) as unknown as Record<string, unknown> | undefined;
  // readMetadata answers an unknown name with an empty record rather than an error.
  if (!raw || typeof raw.reportType !== 'string' || raw.reportType === '') {
    throw notFound(value === fullName ? fullName : `${value} (${fullName})`);
  }
  return { ...reportFromMetadata(raw), fullName };
}
