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

/* eslint-disable no-await-in-loop */
/* eslint-disable complexity */
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ComponentSet, type SourceComponent } from '@salesforce/source-deploy-retrieve';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { type ConfigSchema, loadJsonConfig } from '@simplysf/simply-core';
import { getGitFileStatus, type GitFileStatus } from './gitFileStatus.js';
import {
  buildPermissionSetXml,
  type FieldPermission,
  type ObjectPermission,
  type PermissionSetTemplateData,
  type RecordTypeVisibility,
  type TabSetting,
} from './permissionSetXmlTemplate.js';
import { type PermissionSetBuildConfig, PermissionSetBuildConfigSchema } from './schemas/permissionSetBuildConfig.js';
import { PERMISSION_SET_BUILD_FILE_SUFFIX, PermissionSetBuildFileSchema } from './schemas/permissionSetBuildFile.js';

/** Baseline permission profile applied before config overrides. */
export type PermissionSetType = 'read-only' | 'view-all' | 'modify-all';

/** The error conditions this module signals structurally (via `code`) rather than by message text, so a `Messages`-based caller (the CLI) can map each one to its own error key without string-matching. */
export type PermissionSetBuildErrorCode =
  'scan-failed' | 'invalid-config' | 'config-not-found' | 'directory-not-found' | 'legacy-format' | 'duplicate-name';

export class PermissionSetBuildError extends Error {
  public readonly code: PermissionSetBuildErrorCode;
  /** The raw values a `Messages`-based caller needs to reproduce its own error text: `[detail]` for `scan-failed`, `[filePath, detail]` for `invalid-config`, `[filePath]` for `config-not-found` and `legacy-format`, `[directory, permissionSetName]` for `directory-not-found`, `[permissionSetName, firstFile, secondFile]` for `duplicate-name`. */
  public readonly args: string[];

  public constructor(code: PermissionSetBuildErrorCode, message: string, args: string[] = [message]) {
    super(message);
    this.name = 'PermissionSetBuildError';
    this.code = code;
    this.args = args;
  }
}

/** The subset of a parsed `CustomField` metadata file's contents the scan reads. */
type CustomFieldXml = { CustomField?: { required?: string | boolean; type?: string } };

/**
 * The permission-relevant metadata discovered in a source directory. Independent of any
 * permission set's settings, so one scan can feed every permission set built from that directory.
 */
export type PermissionSetSourceScan = {
  /** `CustomObject` API names. */
  objects: string[];
  /** Fields that can carry field permissions (required and master-detail fields are excluded). */
  fields: Array<{ object: string; field: string }>;
  /** `CustomTab` API names. */
  tabs: string[];
  /** Record types found under scanned objects. */
  recordTypes: Array<{ object: string; recordType: string }>;
  /**
   * The metadata file each object (keyed `Object`) and field (keyed `Object.Field`) was read from,
   * relative to the current directory when inside it, with `/` separators. Optional so a hand-built
   * scan still compiles; without it, an explanation names no files.
   */
  sources?: { objects: Record<string, string>; fields: Record<string, string> };
  /** Fields found but left out of `fields` because they can't carry field permissions. */
  omittedFields?: OmittedField[];
};

/** A scanned field that can't carry field permissions, and so gets none. */
export type OmittedField = {
  /** `Object.Field`. */
  field: string;
  reason: 'required' | 'master-detail';
  /** The `.field-meta.xml` it was read from, as in {@link PermissionSetSourceScan.sources}. */
  path: string;
};

/**
 * Why an object's fields are granted the way they are.
 *
 * `baseline`: the scan found the object's `.object-meta.xml`, so it has an object permission whose
 * `viewAllFields` the `type` baseline set (`true` for `read-only` and `view-all`, `false` for `modify-all`).
 *
 * `no-object-metadata`: the scan found fields but no `.object-meta.xml` (typical for a standard
 * object), so there's no baseline object permission and each field gets its own permission.
 *
 * `config-override`: `objectPermissions.<Object>.viewAllFields` in the overrides set it.
 *
 * `config-only`: the object isn't in the source at all; only the overrides mention it.
 */
export type FieldAccessReason = 'baseline' | 'no-object-metadata' | 'config-override' | 'config-only';

/** How an object's fields end up granted: by `viewAllFields`, by individual field permissions, or not at all. */
export type FieldAccess = 'view-all-fields' | 'field-permissions' | 'none';

/** A metadata file that decided some of a permission set's contents, and how git sees it. */
export type SourceFile = { path: string; git: GitFileStatus };

/** How one object's access in a generated permission set was decided, and from which files. */
export type ObjectAccessDecision = {
  object: string;
  fieldAccess: FieldAccess;
  /**
   * How many field permissions the permission set grants on this object. Under `viewAllFields`, only
   * the fields the overrides name.
   */
  fieldPermissionCount: number;
  reason: FieldAccessReason;
  /** The object's `.object-meta.xml`, when the scan found one. Its presence alone creates the object permission. */
  objectFile?: SourceFile;
  /**
   * The scanned `.field-meta.xml` files behind this object's field permissions. Empty under
   * `viewAllFields`, where field files change nothing.
   */
  fieldFiles: SourceFile[];
  /** The object permission granted, if any. */
  objectPermission?: ObjectPermission;
};

/**
 * Why each object in one permission set got the access it got, alongside the output path and counts
 * {@link generatePermissionSets} would report for it. See {@link explainPermissionSets}.
 */
export type PermissionSetExplanation = PermissionSetBuildResult & {
  type: PermissionSetType;
  directory: string;
  /** Where the overrides came from, when there are any. See {@link PermissionSetSpec.configFile}. */
  configFile?: string;
  /** One entry per object with an object or field permission, sorted by API name. */
  objects: ObjectAccessDecision[];
  omittedFields: OmittedField[];
};

/** A deciding file git doesn't track, found by {@link findUntrackedSources}. */
export type UntrackedSource = {
  permissionSet: string;
  object: string;
  path: string;
  git: 'untracked' | 'ignored';
};

/** How to compile a single permission set from a {@link PermissionSetSourceScan}. */
export type PermissionSetBuildOptions = {
  type: PermissionSetType;
  /** API name; also the default label and the output filename. */
  name: string;
  label?: string;
  description?: string;
  includeRecordTypes: boolean;
  config?: PermissionSetBuildConfig;
};

/** A fully resolved permission set to generate: build options plus where to scan and write. */
export type PermissionSetSpec = PermissionSetBuildOptions & {
  directory: string;
  output: string;
  /**
   * Where `config` came from, for explanations only: the overrides file, or the permission set build
   * file itself when its overrides are inline.
   */
  configFile?: string;
};

/** Where a generated permission set was written, and how many permissions it grants. */
export type PermissionSetBuildResult = {
  name: string;
  path: string;
  objectPermissionCount: number;
  fieldPermissionCount: number;
};

/**
 * How a permission set file on disk compares with what would be generated for it: `up-to-date` when
 * semantically equal (formatting aside), `drifted` when it differs or isn't well-formed XML, and
 * `missing` when there's no file.
 */
export type PermissionSetCheckStatus = 'up-to-date' | 'drifted' | 'missing';

/** Where a permission set would be written, how many permissions it would grant, and whether the file there matches. */
export type PermissionSetCheckResult = PermissionSetBuildResult & {
  status: PermissionSetCheckStatus;
};

/** Why a parsed `CustomField` can't carry field permissions, or `undefined` when it can. */
function permissionlessReason(customField: CustomFieldXml['CustomField']): OmittedField['reason'] | undefined {
  if (customField?.type === 'MasterDetail') return 'master-detail';
  if (customField !== undefined && String(customField.required) === 'true') return 'required';
  return undefined;
}

/** `file` relative to the current directory when inside it (absolute otherwise), with `/` separators. */
function toDisplayPath(file: string | undefined): string {
  if (!file) return '';
  const relative = path.relative(process.cwd(), file);
  const shown = relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : file;
  return shown.split(path.sep).join('/');
}

/**
 * Scans a Salesforce source directory for custom objects, fields, tabs, and record types.
 *
 * @throws {PermissionSetBuildError} `scan-failed` if `ComponentSet.fromSource` can't resolve `directory`.
 */
export async function scanPermissionSetSource(directory: string): Promise<PermissionSetSourceScan> {
  let components: ComponentSet;
  try {
    components = ComponentSet.fromSource(directory);
  } catch (error) {
    throw new PermissionSetBuildError('scan-failed', (error as Error).message);
  }

  const objects = new Set<string>();
  const fields = new Map<string, { object: string; field: string }>();
  const tabs = new Set<string>();
  const recordTypes = new Map<string, { object: string; recordType: string }>();
  const sources: NonNullable<PermissionSetSourceScan['sources']> = { objects: {}, fields: {} };
  const omittedFields = new Map<string, OmittedField>();

  /** Records a scanned field as permissionable or omitted. */
  const addField = async (object: string, field: SourceComponent): Promise<void> => {
    const key = `${object}.${field.name}`;
    const fieldPath = toDisplayPath(field.xml);
    const reason = permissionlessReason((await field.parseXml<CustomFieldXml>()).CustomField);
    if (reason) {
      omittedFields.set(key, { field: key, reason, path: fieldPath });
      return;
    }
    fields.set(key, { object, field: field.name });
    sources.fields[key] = fieldPath;
  };

  for (const rawComponent of components) {
    const component = rawComponent as SourceComponent;

    if (component.type.name === 'CustomObject') {
      objects.add(component.fullName);
      sources.objects[component.fullName] = toDisplayPath(component.xml);

      // A child's `fullName` is already `Object.Child`; `name` is the bare child name.
      for (const child of component.getChildren()) {
        if (child.type.name === 'CustomField') {
          await addField(component.fullName, child);
        } else if (child.type.name === 'RecordType') {
          recordTypes.set(`${component.fullName}.${child.name}`, {
            object: component.fullName,
            recordType: child.name,
          });
        }
      }
    } else if (component.type.name === 'CustomField') {
      // A field whose object has no `.object-meta.xml` in the source (typically a standard object).
      await addField(component.parent?.name ?? '', component);
    } else if (component.type.name === 'CustomTab') {
      tabs.add(component.name);
    }
  }

  return {
    objects: [...objects],
    fields: [...fields.values()],
    tabs: [...tabs],
    recordTypes: [...recordTypes.values()],
    sources,
    omittedFields: [...omittedFields.values()],
  };
}

/**
 * Applies the `type` baseline to the scanned metadata, layers the config overrides on top, and
 * assembles the permission set's template data with every permission list sorted by API name.
 *
 * Baselines: every type grants read on each scanned object and tab visibility; `read-only` and
 * `view-all` also grant View All Fields (so no field permissions are emitted, except for fields the
 * overrides name, which are always emitted), `view-all` adds View
 * All Records, and `modify-all` grants full CRUD, Modify All Records, and edit on every field.
 */
export function compilePermissionSet(
  scan: PermissionSetSourceScan,
  options: PermissionSetBuildOptions,
): PermissionSetTemplateData {
  return compileWithDecisions(scan, options, () => 'unknown').templateData;
}

/**
 * {@link compilePermissionSet}, plus one {@link ObjectAccessDecision} per object, read from the same
 * maps the template data is built from so an explanation can't disagree with the generated XML.
 *
 * @param gitStatus - The git status of a scanned file, as named in `scan.sources`.
 */
function compileWithDecisions(
  scan: PermissionSetSourceScan,
  options: PermissionSetBuildOptions,
  gitStatus: (file: string) => GitFileStatus,
): { templateData: PermissionSetTemplateData; decisions: ObjectAccessDecision[] } {
  const { type, config } = options;

  const objectPermissions = new Map<string, ObjectPermission>();
  const fieldPermissions = new Map<string, Map<string, FieldPermission>>();
  const tabSettings = new Map<string, TabSetting>();
  const recordTypeVisibilities = new Map<string, Map<string, RecordTypeVisibility>>();

  for (const objectName of scan.objects) {
    objectPermissions.set(objectName, {
      object: objectName,
      allowCreate: false,
      allowDelete: false,
      allowEdit: false,
      allowRead: true,
      modifyAllRecords: false,
      viewAllRecords: type === 'view-all',
      viewAllFields: false,
    });
  }

  for (const { object, field } of scan.fields) {
    if (!fieldPermissions.has(object)) {
      fieldPermissions.set(object, new Map());
    }
    fieldPermissions.get(object)?.set(field, { field: `${object}.${field}`, readable: true, editable: false });
  }

  for (const tab of scan.tabs) {
    tabSettings.set(tab, { tab, visibility: 'Visible' });
  }

  if (options.includeRecordTypes) {
    for (const { object, recordType } of scan.recordTypes) {
      if (!recordTypeVisibilities.has(object)) {
        recordTypeVisibilities.set(object, new Map());
      }
      recordTypeVisibilities.get(object)?.set(recordType, { recordType: `${object}.${recordType}`, visible: true });
    }
  }

  if (type === 'read-only' || type === 'view-all') {
    for (const permission of objectPermissions.values()) {
      permission.viewAllFields = true;
    }
  }

  if (type === 'modify-all') {
    for (const permission of objectPermissions.values()) {
      permission.allowCreate = true;
      permission.allowDelete = true;
      permission.allowEdit = true;
      permission.allowRead = true;
      permission.modifyAllRecords = true;
      permission.viewAllRecords = true;
    }
    for (const fields of fieldPermissions.values()) {
      for (const field of fields.values()) {
        field.editable = true;
        field.readable = true;
      }
    }
  }

  if (config?.objectPermissions) {
    for (const [objectName, objectPerms] of Object.entries(config.objectPermissions)) {
      if (!objectPermissions.has(objectName)) {
        objectPermissions.set(objectName, {
          object: objectName,
          allowCreate: false,
          allowDelete: false,
          allowEdit: false,
          allowRead: false,
          modifyAllRecords: false,
          viewAllRecords: false,
          viewAllFields: false,
        });
      }
      const permission = objectPermissions.get(objectName);
      if (permission) {
        permission.allowRead = objectPerms.allowRead ?? permission.allowRead;
        permission.allowCreate = objectPerms.allowCreate ?? permission.allowCreate;
        permission.allowEdit = objectPerms.allowEdit ?? permission.allowEdit;
        permission.allowDelete = objectPerms.allowDelete ?? permission.allowDelete;
        permission.modifyAllRecords = objectPerms.modifyAllRecords ?? permission.modifyAllRecords;
        permission.viewAllRecords = objectPerms.viewAllRecords ?? permission.viewAllRecords;
        permission.viewAllFields = objectPerms.viewAllFields ?? permission.viewAllFields;
      }
    }
  }

  if (config?.fieldPermissions) {
    for (const [fullFieldName, fieldPerms] of Object.entries(config.fieldPermissions)) {
      const [objectName, fieldName] = fullFieldName.split('.');
      if (!fieldPermissions.has(objectName)) {
        fieldPermissions.set(objectName, new Map());
      }
      const fieldMap = fieldPermissions.get(objectName);
      let field = fieldMap?.get(fieldName);
      if (!field) {
        field = { field: fullFieldName, readable: false, editable: false };
        fieldMap?.set(fieldName, field);
      }
      field.readable = fieldPerms.readable ?? field.readable;
      field.editable = fieldPerms.editable ?? field.editable;
    }
  }

  if (config?.tabSettings) {
    for (const [tabName, tabPerms] of Object.entries(config.tabSettings)) {
      if (!tabSettings.has(tabName)) {
        tabSettings.set(tabName, { tab: tabName, visibility: 'None' });
      }
      const setting = tabSettings.get(tabName);
      if (setting) {
        setting.visibility = tabPerms.visibility ?? setting.visibility;
      }
    }
  }

  if (config?.recordTypeVisibilities) {
    for (const [fullRecordTypeName, rtPerms] of Object.entries(config.recordTypeVisibilities)) {
      const [objectName, recordTypeName] = fullRecordTypeName.split('.');
      if (!recordTypeVisibilities.has(objectName)) {
        recordTypeVisibilities.set(objectName, new Map());
      }
      const rtMap = recordTypeVisibilities.get(objectName);
      let recordType = rtMap?.get(recordTypeName);
      if (!recordType) {
        recordType = { recordType: fullRecordTypeName, visible: false };
        rtMap?.set(recordTypeName, recordType);
      }
      recordType.visible = rtPerms.visible ?? recordType.visible;
    }
  }

  const templateData: PermissionSetTemplateData = {
    label: options.label ?? options.name,
    description: options.description,
    hasActivationRequired: config?.hasActivationRequired ?? false,
    objectPermissions: [...objectPermissions.values()],
    fieldPermissions: [],
    tabSettings: [...tabSettings.values()],
    recordTypeVisibilities: [],
    userPermissions: [],
  };

  /**
   * The field permissions emitted for `objectName`. Under View All Fields, scanned fields are covered
   * and dropped, but a field the overrides name is always kept: it's there on purpose, and View All
   * Fields grants read, never edit.
   */
  const emittedFields = (objectName: string): FieldPermission[] => {
    const fields = [...(fieldPermissions.get(objectName)?.values() ?? [])];
    return objectPermissions.get(objectName)?.viewAllFields
      ? fields.filter(({ field }) => config?.fieldPermissions?.[field] !== undefined)
      : fields;
  };

  for (const objectName of fieldPermissions.keys()) {
    templateData.fieldPermissions.push(...emittedFields(objectName));
  }

  for (const recordTypes of recordTypeVisibilities.values()) {
    templateData.recordTypeVisibilities.push(...recordTypes.values());
  }

  if (config?.userPermissions) {
    for (const [name, enabled] of Object.entries(config.userPermissions)) {
      templateData.userPermissions.push({ name, enabled });
    }
  }

  templateData.objectPermissions.sort((a, b) => a.object.localeCompare(b.object));
  templateData.fieldPermissions.sort((a, b) => a.field.localeCompare(b.field));
  templateData.tabSettings.sort((a, b) => a.tab.localeCompare(b.tab));
  templateData.recordTypeVisibilities.sort((a, b) => a.recordType.localeCompare(b.recordType));
  templateData.userPermissions.sort((a, b) => a.name.localeCompare(b.name));

  const scannedObjects = new Set(scan.objects);
  const scannedFieldObjects = new Set(scan.fields.map(({ object }) => object));
  const sourceFile = (file: string | undefined): SourceFile | undefined =>
    file ? { path: file, git: gitStatus(file) } : undefined;

  const decisions = [...new Set([...objectPermissions.keys(), ...fieldPermissions.keys()])]
    .sort((a, b) => a.localeCompare(b))
    .map((object): ObjectAccessDecision => {
      const objectPermission = objectPermissions.get(object);
      const viewAllFields = objectPermission?.viewAllFields === true;
      const fields = emittedFields(object);

      let reason: FieldAccessReason;
      if (config?.objectPermissions?.[object]?.viewAllFields !== undefined) {
        reason = 'config-override';
      } else if (scannedObjects.has(object)) {
        reason = 'baseline';
      } else if (scannedFieldObjects.has(object)) {
        reason = 'no-object-metadata';
      } else {
        reason = 'config-only';
      }

      return {
        object,
        fieldAccess: viewAllFields ? 'view-all-fields' : fields.length > 0 ? 'field-permissions' : 'none',
        fieldPermissionCount: fields.length,
        reason,
        objectFile: scannedObjects.has(object) ? sourceFile(scan.sources?.objects[object]) : undefined,
        // Under View All Fields the overrides, not field files, decide which fields get a permission.
        fieldFiles: (viewAllFields ? [] : fields)
          .map(({ field }) => sourceFile(scan.sources?.fields[field]))
          .filter((file): file is SourceFile => file !== undefined)
          .sort((a, b) => a.path.localeCompare(b.path)),
        objectPermission: objectPermission ? { ...objectPermission } : undefined,
      };
    });

  return { templateData, decisions };
}

/** The contents of `file`, or `undefined` when it doesn't exist. */
async function readIfExists(file: string): Promise<string | undefined> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * `rendered` (LF line endings, no final newline) in `existing`'s formatting: its line endings, taken
 * from its first line break, and its final newline or lack of one. Unchanged when there's no
 * existing file or it has no line break, so a new file is LF, as before.
 */
function matchLineEndings(rendered: string, existing: string | undefined): string {
  const eol = existing?.match(/\r?\n/)?.[0];
  if (!existing || !eol) return rendered;
  const lines = eol === '\n' ? rendered : rendered.replace(/\n/g, eol);
  return /\r?\n$/.test(existing) ? `${lines}${eol}` : lines;
}

/**
 * Renders `templateData` to `<output>/<name>.permissionset-meta.xml`, creating `output` if needed
 * and overwriting any existing file. An existing file keeps its line endings (LF or CRLF) and its
 * final newline, so a rebuild doesn't produce a whitespace-only diff.
 */
export async function writePermissionSet(
  templateData: PermissionSetTemplateData,
  name: string,
  output: string,
): Promise<PermissionSetBuildResult> {
  const result = toBuildResult(templateData, name, output);
  await fs.mkdir(output, { recursive: true });
  const existing = await readIfExists(result.path);
  await fs.writeFile(result.path, matchLineEndings(buildPermissionSetXml(templateData), existing));

  return result;
}

/** The output path and permission counts for `templateData`, without rendering or writing anything. */
function toBuildResult(
  templateData: PermissionSetTemplateData,
  name: string,
  output: string,
): PermissionSetBuildResult {
  return {
    name,
    path: path.join(output, `${name}.permissionset-meta.xml`),
    objectPermissionCount: templateData.objectPermissions.length,
    fieldPermissionCount: templateData.fieldPermissions.length,
  };
}

/**
 * Parses into an ordered tree that drops what formatters change (indentation, line endings, the XML
 * declaration, comments) and keeps what Salesforce reads: element names and order, attributes, and
 * text. Values stay strings so `true` and `True` aren't conflated.
 */
const comparisonParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  ignoreDeclaration: true,
  parseTagValue: false,
  parseAttributeValue: false,
});

/** Whether two XML documents are semantically equal; an `actual` that isn't well-formed never is. */
function isSameXml(expected: string, actual: string): boolean {
  if (XMLValidator.validate(actual) !== true) {
    return false;
  }
  return JSON.stringify(comparisonParser.parse(expected)) === JSON.stringify(comparisonParser.parse(actual));
}

/**
 * Compares what `templateData` renders to with `<output>/<name>.permissionset-meta.xml`, writing
 * nothing. See {@link PermissionSetCheckStatus} for what counts as drift.
 */
async function checkPermissionSet(
  templateData: PermissionSetTemplateData,
  name: string,
  output: string,
): Promise<PermissionSetCheckResult> {
  const result = toBuildResult(templateData, name, output);

  const existing = await readIfExists(result.path);
  if (existing === undefined) {
    return { ...result, status: 'missing' };
  }

  return { ...result, status: isSameXml(buildPermissionSetXml(templateData), existing) ? 'up-to-date' : 'drifted' };
}

/** Loads and validates a JSON config file, reporting malformed JSON and schema violations alike as `invalid-config`. */
async function loadValidatedJson<T>(filePath: string, schema: ConfigSchema<T>): Promise<T> {
  if (!existsSync(filePath)) {
    throw new PermissionSetBuildError('config-not-found', `Configuration file ${filePath} does not exist.`, [filePath]);
  }
  let parsed;
  try {
    parsed = await loadJsonConfig(filePath, schema);
  } catch (error) {
    const detail = (error as Error).message;
    throw new PermissionSetBuildError('invalid-config', `${filePath}: ${detail}`, [filePath, detail]);
  }
  if (!parsed.success) {
    throw new PermissionSetBuildError('invalid-config', `${filePath}: ${parsed.message}`, [filePath, parsed.message]);
  }
  return parsed.data;
}

/**
 * Loads a permission set's overrides file (the `simply permissions build --config` format).
 *
 * @throws {PermissionSetBuildError} `config-not-found` or `invalid-config`.
 */
export async function loadPermissionSetBuildConfig(filePath: string): Promise<PermissionSetBuildConfig> {
  return loadValidatedJson(filePath, PermissionSetBuildConfigSchema);
}

/** Whether `filePath` holds a JSON object in the pre-0.7 format: a `permissionSets` list rather than one permission set. */
async function isLegacyPermissionSetsFile(filePath: string): Promise<boolean> {
  try {
    const value: unknown = JSON.parse(await fs.readFile(filePath, 'utf8'));
    return typeof value === 'object' && value !== null && 'permissionSets' in value;
  } catch {
    return false;
  }
}

/**
 * Loads a permission set build file into a {@link PermissionSetSpec}: loads a file-referenced
 * overrides `config` and checks that the source directory exists, so a caller that validates with
 * this before calling {@link generatePermissionSets} writes nothing when the file is invalid.
 * Relative paths are returned as written (resolved against the current directory by whatever uses
 * them), not against the file's location.
 *
 * @throws {PermissionSetBuildError} `config-not-found` or `invalid-config` (the file itself or a
 * referenced overrides file), `legacy-format` for a file in the old `permissionSets` list format, or
 * `directory-not-found`.
 */
export async function loadPermissionSetBuildFile(filePath: string): Promise<PermissionSetSpec> {
  let file;
  try {
    file = await loadValidatedJson(filePath, PermissionSetBuildFileSchema);
  } catch (error) {
    // Only re-read on failure, to tell an old-format file apart from an ordinary invalid one.
    if (
      error instanceof PermissionSetBuildError &&
      error.code === 'invalid-config' &&
      (await isLegacyPermissionSetsFile(filePath))
    ) {
      throw new PermissionSetBuildError(
        'legacy-format',
        `${filePath} uses the old format, a "permissionSets" list, which is no longer supported.`,
        [filePath],
      );
    }
    throw error;
  }

  if (!existsSync(file.directory)) {
    throw new PermissionSetBuildError(
      'directory-not-found',
      `Source directory ${file.directory} for permission set ${file.name} does not exist.`,
      [file.directory, file.name],
    );
  }

  return {
    type: file.type,
    name: file.name,
    label: file.label,
    description: file.description,
    directory: file.directory,
    output: file.output,
    includeRecordTypes: file.includeRecordTypes ?? false,
    config: typeof file.config === 'string' ? await loadPermissionSetBuildConfig(file.config) : file.config,
    configFile: typeof file.config === 'string' ? file.config : file.config ? filePath : undefined,
  };
}

/**
 * Checks that no two permission set build files declare the same permission set name. Without this,
 * the later file silently overwrites the earlier one's output.
 *
 * @param entries - Each loaded spec with the file that declared it, in the order they'll be built.
 * @throws {PermissionSetBuildError} `duplicate-name`, naming the first duplicate and both files.
 */
export function assertUniquePermissionSetNames(entries: Array<{ file: string; spec: PermissionSetSpec }>): void {
  const declaredBy = new Map<string, string>();
  for (const { file, spec } of entries) {
    const first = declaredBy.get(spec.name);
    if (first !== undefined) {
      throw new PermissionSetBuildError(
        'duplicate-name',
        `Permission set ${spec.name} is defined by both ${first} and ${file}.`,
        [spec.name, first, file],
      );
    }
    declaredBy.set(spec.name, file);
  }
}

/** Directories {@link findPermissionSetBuildFiles} never searches: dependencies, VCS data, and Salesforce CLI state. */
const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git', '.sf', '.sfdx']);

/**
 * Every permission set build file under the current directory: each file whose name ends in
 * {@link PERMISSION_SET_BUILD_FILE_SUFFIX}, found by walking the tree. Skipped directories are pruned
 * rather than filtered afterwards, so `node_modules` is never read, and symbolic links aren't followed.
 * Doesn't consult git: tracked, untracked, and ignored files are all found.
 *
 * @returns Paths relative to the current directory with `/` separators, sorted.
 */
export async function findPermissionSetBuildFiles(): Promise<string[]> {
  const matches: string[] = [];

  const walk = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const relativePath = dir === '.' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) {
          // eslint-disable-next-line no-await-in-loop -- depth-first keeps the open directory handles to one
          await walk(relativePath);
        }
      } else if (entry.isFile() && entry.name.endsWith(PERMISSION_SET_BUILD_FILE_SUFFIX)) {
        matches.push(relativePath);
      }
    }
  };

  await walk('.');
  return matches.sort();
}

/**
 * Scans and compiles each spec in order. Each distinct source directory is scanned once (and, with
 * `explain`, its git status looked up once) and the result reused for every permission set built from
 * it. Shared by {@link generatePermissionSets}, {@link checkPermissionSets}, and
 * {@link explainPermissionSets} so they can't disagree about what a spec compiles to.
 *
 * @param explain - Whether to build each spec's {@link PermissionSetExplanation}, which costs a git lookup per directory.
 */
async function* compilePermissionSets(
  specs: PermissionSetSpec[],
  onPermissionSet: ((name: string) => void) | undefined,
  explain: boolean,
): AsyncGenerator<{
  spec: PermissionSetSpec;
  templateData: PermissionSetTemplateData;
  explanation?: PermissionSetExplanation;
}> {
  const scans = new Map<string, { scan: PermissionSetSourceScan; gitStatus?: (file: string) => GitFileStatus }>();

  for (const spec of specs) {
    onPermissionSet?.(spec.name);

    const scanKey = path.resolve(spec.directory);
    let scanned = scans.get(scanKey);
    if (!scanned) {
      scanned = { scan: await scanPermissionSetSource(spec.directory) };
      scans.set(scanKey, scanned);
    }
    if (explain && !scanned.gitStatus) {
      scanned.gitStatus = await getGitFileStatus(spec.directory);
    }

    const { templateData, decisions } = compileWithDecisions(
      scanned.scan,
      spec,
      scanned.gitStatus ?? ((): GitFileStatus => 'unknown'),
    );
    yield {
      spec,
      templateData,
      explanation: explain
        ? {
            ...toBuildResult(templateData, spec.name, spec.output),
            type: spec.type,
            directory: spec.directory,
            configFile: spec.config ? spec.configFile : undefined,
            objects: decisions,
            omittedFields: scanned.scan.omittedFields ?? [],
          }
        : undefined,
    };
  }
}

/**
 * Scans, compiles, and writes each permission set in order. Each distinct source directory is
 * scanned once and the result reused for every permission set built from it.
 *
 * @param onPermissionSet - Called with each permission set's name just before it's built (for progress output).
 * @param onExplanation - When given, called with each permission set's {@link PermissionSetExplanation}
 * (for example, to warn about {@link findUntrackedSources}) at the cost of a git lookup per source directory.
 * @throws {PermissionSetBuildError} `scan-failed` — see {@link scanPermissionSetSource}.
 */
export async function generatePermissionSets(
  specs: PermissionSetSpec[],
  onPermissionSet?: (name: string) => void,
  onExplanation?: (explanation: PermissionSetExplanation) => void,
): Promise<PermissionSetBuildResult[]> {
  const results: PermissionSetBuildResult[] = [];
  for await (const { spec, templateData, explanation } of compilePermissionSets(
    specs,
    onPermissionSet,
    onExplanation !== undefined,
  )) {
    if (explanation) onExplanation?.(explanation);
    results.push(await writePermissionSet(templateData, spec.name, spec.output));
  }
  return results;
}

/**
 * Scans and compiles each permission set exactly as {@link generatePermissionSets} does, but writes
 * nothing: returns, per spec, how each object's access was decided and which source files (with
 * their git status) decided it.
 *
 * @param onPermissionSet - Called with each permission set's name just before it's explained (for progress output).
 * @throws {PermissionSetBuildError} `scan-failed` — see {@link scanPermissionSetSource}.
 */
export async function explainPermissionSets(
  specs: PermissionSetSpec[],
  onPermissionSet?: (name: string) => void,
): Promise<PermissionSetExplanation[]> {
  const explanations: PermissionSetExplanation[] = [];
  for await (const { explanation } of compilePermissionSets(specs, onPermissionSet, true)) {
    if (explanation) explanations.push(explanation);
  }
  return explanations;
}

/**
 * The deciding files in `explanation` that git doesn't track: every object's `.object-meta.xml`, and
 * the `.field-meta.xml` files behind its field permissions, that are `untracked` or `ignored`. Such a
 * file changes the generated permission set, but won't be in anyone else's checkout, so it usually
 * means metadata left behind by `sf project retrieve start`.
 */
export function findUntrackedSources(explanation: PermissionSetExplanation): UntrackedSource[] {
  return explanation.objects.flatMap(({ object, objectFile, fieldFiles }) =>
    [objectFile, ...fieldFiles].flatMap((file) =>
      file && (file.git === 'untracked' || file.git === 'ignored')
        ? [{ permissionSet: explanation.name, object, path: file.path, git: file.git }]
        : [],
    ),
  );
}

/**
 * Scans and compiles each permission set exactly as {@link generatePermissionSets} does, but compares
 * the result with the file already at its output path instead of writing it — so CI can check that
 * generated permission sets haven't drifted from their source metadata. Writes nothing.
 *
 * @param onPermissionSet - Called with each permission set's name just before it's checked (for progress output).
 * @param onExplanation - As for {@link generatePermissionSets}.
 * @throws {PermissionSetBuildError} `scan-failed` — see {@link scanPermissionSetSource}.
 */
export async function checkPermissionSets(
  specs: PermissionSetSpec[],
  onPermissionSet?: (name: string) => void,
  onExplanation?: (explanation: PermissionSetExplanation) => void,
): Promise<PermissionSetCheckResult[]> {
  const results: PermissionSetCheckResult[] = [];
  for await (const { spec, templateData, explanation } of compilePermissionSets(
    specs,
    onPermissionSet,
    onExplanation !== undefined,
  )) {
    if (explanation) onExplanation?.(explanation);
    results.push(await checkPermissionSet(templateData, spec.name, spec.output));
  }
  return results;
}
