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

import type { FieldType } from './schema.js';

/** A standard report column's SOQL field, as a path from the report type's object. */
export type StandardColumn = { field: string; type: FieldType };

export type StandardReportType = {
  /** The FROM object. */
  object: string;
  /**
   * The objects a custom field column (`<Object>.<Field__c>`) can be on, keyed by that prefix: the
   * relationship path to it from the FROM object (`''` for the FROM object itself) and its name.
   */
  objects: Record<string, { path: string; object: string }>;
  /** Keyed by report column name. Columns not listed here have no SOQL field. */
  columns: Record<string, StandardColumn>;
  /**
   * The condition for each `scope` value: `null` for none, and `{userId}` where the running user's
   * ID goes. A value not listed is a gap.
   */
  scopes: Record<string, string | null>;
  /** The condition for each `params` name and value: `null` for none. A pair not listed is a gap. */
  params: Record<string, Record<string, string | null>>;
};

// How these maps were made: the columns are every column `GET /analytics/reportTypes/<type>`
// lists, and the scope and param values are those the same describe offers. Each column is mapped
// to the field it shows. A column with no single field behind it, such as an address line, an age
// or a duration, is left out, so the converter reports it as a gap. See CONTRIBUTING.md for adding
// a type or a column.

const col = (field: string, type: FieldType = 'string'): StandardColumn => ({ field, type });

const audit = (prefix = ''): Record<string, StandardColumn> => ({
  [`${prefix}CREATED`]: col('CreatedBy.Name'),
  [`${prefix}CREATED_ALIAS`]: col('CreatedBy.Alias'),
  [`${prefix}LAST_UPDATE_BY`]: col('LastModifiedBy.Name'),
  [`${prefix}LAST_UPDATE_BY_ALIAS`]: col('LastModifiedBy.Alias'),
});

const address = (
  keyPrefix: string,
  keys: { street: string; city: string; state: string; zip: string; country: string },
  fieldPrefix: string,
): Record<string, StandardColumn> => ({
  [`${keyPrefix}${keys.street}`]: col(`${fieldPrefix}Street`, 'textarea'),
  [`${keyPrefix}${keys.city}`]: col(`${fieldPrefix}City`),
  [`${keyPrefix}${keys.state}`]: col(`${fieldPrefix}State`),
  [`${keyPrefix}${keys.zip}`]: col(`${fieldPrefix}PostalCode`),
  [`${keyPrefix}${keys.country}`]: col(`${fieldPrefix}Country`),
});

const ADDRESS_KEYS = { street: '_STREET', city: '_CITY', state: '_STATE', zip: '_ZIP', country: '_COUNTRY' };
const DOT_ADDRESS_KEYS = { street: '.STREET', city: '.CITY', state: '.STATE', zip: '.ZIP', country: '.COUNTRY' };

// Account columns shared by the types that include an account, with `a` the path to the account.
const accountColumns = (a: string): Record<string, StandardColumn> => ({
  SALES: col(`${a}AnnualRevenue`, 'currency'),
  TICKER: col(`${a}TickerSymbol`),
  SIC: col(`${a}Sic`),
  EMPLOYEES: col(`${a}NumberOfEmployees`, 'int'),
  OWNERSHIP: col(`${a}Ownership`, 'picklist'),
  ACCOUNT_NUMBER: col(`${a}AccountNumber`),
});

const OWNER_SCOPES = { user: 'OwnerId = {userId}', organization: null };

const probabilityParams = (): Record<string, string | null> => {
  const values: Record<string, string | null> = { '>0': null };
  for (const n of [10, 20, 30, 40, 50, 60, 70, 80, 90]) {
    values[`gt${n}`] = `Probability > ${n}`;
    values[`lt${n}`] = `Probability < ${n}`;
  }
  return values;
};

// `co` is on every report these types create, whatever its settings; it doesn't change the rows.
const CO = { co: { '0': null, '1': null } };

const OPPORTUNITY: StandardReportType = {
  object: 'Opportunity',
  objects: { Opportunity: { path: '', object: 'Opportunity' }, Account: { path: 'Account.', object: 'Account' } },
  columns: {
    ...audit(),
    OPPORTUNITY_NAME: col('Name'),
    TYPE: col('Type', 'picklist'),
    LEAD_SOURCE: col('LeadSource', 'picklist'),
    AMOUNT: col('Amount', 'currency'),
    OPP_QUANTITY: col('TotalOpportunityQuantity', 'double'),
    EXP_AMOUNT: col('ExpectedRevenue', 'currency'),
    CLOSED: col('IsClosed', 'boolean'),
    WON: col('IsWon', 'boolean'),
    CLOSE_DATE: col('CloseDate', 'date'),
    CLOSE_DATE2: col('CloseDate', 'date'),
    CLOSE_MONTH: col('CloseDate', 'date'),
    LAST_STAGE_CHANGE_DATE: col('LastStageChangeDate', 'datetime'),
    NEXT_STEP: col('NextStep'),
    STAGE_NAME: col('StageName', 'picklist'),
    PROBABILITY: col('Probability', 'percent'),
    FISCAL_YEAR: col('FiscalYear', 'int'),
    FORECAST_CATEGORY: col('ForecastCategoryName', 'picklist'),
    OPPORTUNITY_ID: col('Id', 'id'),
    LAST_ACTIVITY: col('LastActivityDate', 'date'),
    DESCRIPTION: col('Description', 'textarea'),
    HASOPPLINEITEM: col('HasOpportunityLineItem', 'boolean'),
    CREATED_DATE: col('CreatedDate', 'datetime'),
    LAST_UPDATE: col('LastModifiedDate', 'datetime'),
    PRIVATE: col('IsPrivate', 'boolean'),
    PUSH_COUNT: col('PushCount', 'int'),
    CAMPAIGN_SOURCE: col('Campaign.Name'),
    FULL_NAME: col('Owner.Name'),
    ROLLUP_DESCRIPTION: col('Owner.UserRole.Name'),
    ALIAS: col('Owner.Alias'),
    OWNER_EMAIL: col('Owner.Email', 'email'),
    OWNER_PHONE: col('Owner.Phone', 'phone'),
    OWNER_MOBILE_PHONE: col('Owner.MobilePhone', 'phone'),
    OWNER_MANAGER: col('Owner.Manager.Name'),
    OWNER_TITLE: col('Owner.Title'),
    OWNER_COMPANY: col('Owner.CompanyName'),
    OWNER_DEPARTMENT: col('Owner.Department'),
    OWNER_DIVISION: col('Owner.Division'),
    OWNER_PROFILE: col('Owner.Profile.Name'),
    OWNER_ACTIVE: col('Owner.IsActive', 'boolean'),
    ACCOUNT_NAME: col('Account.Name'),
    ACCOUNT_OWNER: col('Account.Owner.Name'),
    ACCOUNT_OWNER_ALIAS: col('Account.Owner.Alias'),
    PARENT_NAME: col('Account.Parent.Name'),
    PARENT_ID: col('Account.ParentId', 'reference'),
    ...accountColumns('Account.'),
    ACCOUNT_TYPE: col('Account.Type', 'picklist'),
    ACCOUNT_SITE: col('Account.Site'),
    INDUSTRY: col('Account.Industry', 'picklist'),
    RATING: col('Account.Rating', 'picklist'),
    ACCOUNT_ID: col('AccountId', 'reference'),
    ACCOUNT_LAST_ACTIVITY: col('Account.LastActivityDate', 'date'),
    ACCOUNT_CREATED_DATE: col('Account.CreatedDate', 'datetime'),
    ACCOUNT_LAST_UPDATE: col('Account.LastModifiedDate', 'datetime'),
    ACCOUNT_DESCRIPTION: col('Account.Description', 'textarea'),
    ...address('ADDRESS1', ADDRESS_KEYS, 'Account.Billing'),
    ...address('ADDRESS2', ADDRESS_KEYS, 'Account.Shipping'),
    PHONE1: col('Account.Phone', 'phone'),
    PHONE2: col('Account.Fax', 'phone'),
    URL: col('Account.Website', 'url'),
  },
  scopes: OWNER_SCOPES,
  params: {
    ...CO,
    open: { all: null, open: 'IsClosed = FALSE', closed: 'IsClosed = TRUE', closedwon: 'IsWon = TRUE' },
    probability: probabilityParams(),
  },
};

const ACCOUNT_LIST: StandardReportType = {
  object: 'Account',
  objects: { Account: { path: '', object: 'Account' } },
  columns: {
    ...audit(),
    'USERS.NAME': col('Owner.Name'),
    ALIAS: col('Owner.Alias'),
    ROLLUP_DESCRIPTION: col('Owner.UserRole.Name'),
    'ACCOUNT.NAME': col('Name'),
    SITE: col('Site'),
    TYPE: col('Type', 'picklist'),
    RATING: col('Rating', 'picklist'),
    ACCOUNT_SOURCE: col('AccountSource', 'picklist'),
    INDUSTRY: col('Industry', 'picklist'),
    ...accountColumns(''),
    SIC_DESC: col('SicDesc'),
    NAICS_CODE: col('NaicsCode'),
    NAICS_DESC: col('NaicsDesc'),
    DUNS_NUMBER: col('DunsNumber'),
    DBA_NAME: col('Tradestyle'),
    YEAR_STARTED: col('YearStarted'),
    DUE_DATE: col('LastActivityDate', 'date'),
    'PARENT.NAME': col('Parent.Name'),
    PARENT_ID: col('ParentId', 'reference'),
    PSITE: col('Parent.Site'),
    DESCRIPTION: col('Description', 'textarea'),
    CREATED_DATE: col('CreatedDate', 'datetime'),
    LAST_UPDATE: col('LastModifiedDate', 'datetime'),
    ACCOUNT_ID: col('Id', 'id'),
    JIGSAW_KEY: col('Jigsaw'),
    CLEAN_STATUS: col('CleanStatus', 'picklist'),
    OperatingHours: col('OperatingHours.Name'),
    ...address('ADDRESS1', ADDRESS_KEYS, 'Billing'),
    ...address('ADDRESS2', ADDRESS_KEYS, 'Shipping'),
    PHONE1: col('Phone', 'phone'),
    PHONE2: col('Fax', 'phone'),
    URL: col('Website', 'url'),
  },
  scopes: OWNER_SCOPES,
  params: CO,
};

const CONTACT_LIST: StandardReportType = {
  object: 'Contact',
  objects: { Contact: { path: '', object: 'Contact' }, Account: { path: 'Account.', object: 'Account' } },
  columns: {
    CONTACT_OWNER: col('Owner.Name'),
    CONTACT_ALIAS: col('Owner.Alias'),
    ...audit('CONTACT_'),
    SALUTATION: col('Salutation', 'picklist'),
    FIRST_NAME: col('FirstName'),
    LAST_NAME: col('LastName'),
    TITLE: col('Title'),
    DEPARTMENT: col('Department'),
    BIRTHDATE: col('Birthdate', 'date'),
    LEAD_SOURCE: col('LeadSource', 'picklist'),
    ASSISTANT_NAME: col('AssistantName'),
    PHONE6: col('AssistantPhone', 'phone'),
    OWNER_ROLE_DISPLAY: col('Owner.UserRole.Name'),
    OWNER_ROLE: col('Owner.UserRole.Name'),
    LAST_ACTIVITY: col('LastActivityDate', 'date'),
    DESCRIPTION: col('Description', 'textarea'),
    LAST_UPDATE: col('LastModifiedDate', 'datetime'),
    CREATED_DATE: col('CreatedDate', 'datetime'),
    CONTACT_ID: col('Id', 'id'),
    REPORTS_TO: col('ReportsTo.Name'),
    LAST_SIT_REQUEST: col('LastCURequestDate', 'datetime'),
    LAST_SIT_UPDATE: col('LastCUUpdateDate', 'datetime'),
    JIGSAW_KEY: col('Jigsaw'),
    CLEAN_STATUS: col('CleanStatus', 'picklist'),
    ...address('ADDRESS2', ADDRESS_KEYS, 'Mailing'),
    ...address('ADDRESS1', ADDRESS_KEYS, 'Other'),
    PHONE1: col('Phone', 'phone'),
    PHONE3: col('MobilePhone', 'phone'),
    PHONE4: col('HomePhone', 'phone'),
    PHONE5: col('OtherPhone', 'phone'),
    PHONE2: col('Fax', 'phone'),
    EMAIL: col('Email', 'email'),
    EMAIL_BOUNCED_REASON: col('EmailBouncedReason'),
    EMAIL_BOUNCED_DATE: col('EmailBouncedDate', 'datetime'),
    IS_EMAIL_BOUNCED: col('IsEmailBounced', 'boolean'),
    OWNER_FULL_NAME: col('Account.Owner.Name'),
    ALIAS: col('Account.Owner.Alias'),
    ACCOUNT_OWNER_ROLE_DISPLAY: col('Account.Owner.UserRole.Name'),
    ACCOUNT_OWNER_ROLE: col('Account.Owner.UserRole.Name'),
    'ACCOUNT.NAME': col('Account.Name'),
    SITE: col('Account.Site'),
    RATING: col('Account.Rating', 'picklist'),
    ACCOUNT_SOURCE: col('Account.AccountSource', 'picklist'),
    INDUSTRY: col('Account.Industry', 'picklist'),
    TYPE: col('Account.Type', 'picklist'),
    ...accountColumns('Account.'),
    SIC_DESC: col('Account.SicDesc'),
    NAICS_CODE: col('Account.NaicsCode'),
    NAICS_DESC: col('Account.NaicsDesc'),
    DUNS_NUMBER: col('Account.DunsNumber'),
    DBA_NAME: col('Account.Tradestyle'),
    YEAR_STARTED: col('Account.YearStarted'),
    ACCOUNT_ID: col('AccountId', 'reference'),
    'ACCOUNT.LAST_ACTIVITY': col('Account.LastActivityDate', 'date'),
    'PARENT.NAME': col('Account.Parent.Name'),
    PARENT_ID: col('Account.ParentId', 'reference'),
    'ACCOUNT.DESCRIPTION': col('Account.Description', 'textarea'),
    'ACCOUNT.CREATED_DATE': col('Account.CreatedDate', 'datetime'),
    'ACCOUNT.LAST_UPDATE': col('Account.LastModifiedDate', 'datetime'),
    JIGSAW_KEY_A: col('Account.Jigsaw'),
    CLEAN_STATUS_A: col('Account.CleanStatus', 'picklist'),
    ...address('ACCOUNT.ADDRESS1', ADDRESS_KEYS, 'Account.Billing'),
    ...address('ACCOUNT.ADDRESS2', ADDRESS_KEYS, 'Account.Shipping'),
    'ACCOUNT.PHONE1': col('Account.Phone', 'phone'),
    'ACCOUNT.PHONE2': col('Account.Fax', 'phone'),
    URL: col('Account.Website', 'url'),
  },
  // On this type, "my" is My contacts and "user" is My accounts.
  scopes: { my: 'OwnerId = {userId}', user: 'Account.OwnerId = {userId}', organization: null },
  params: CO,
};

const LEAD_LIST: StandardReportType = {
  object: 'Lead',
  objects: { Lead: { path: '', object: 'Lead' } },
  columns: {
    ...audit(),
    OWNER: col('Owner.Name'),
    ALIAS: col('Owner.Alias'),
    SALUTATION: col('Salutation', 'picklist'),
    FIRST_NAME: col('FirstName'),
    LAST_NAME: col('LastName'),
    TITLE: col('Title'),
    COMPANY: col('Company'),
    DESCRIPTION: col('Description', 'textarea'),
    LEAD_SOURCE: col('LeadSource', 'picklist'),
    INDUSTRY: col('Industry', 'picklist'),
    ANNUAL_REVENUE: col('AnnualRevenue', 'currency'),
    STATUS: col('Status', 'picklist'),
    RATING: col('Rating', 'picklist'),
    EMPLOYEES: col('NumberOfEmployees', 'int'),
    COMPANY_DUNS_NUMBER: col('CompanyDunsNumber'),
    CONVERTED: col('IsConverted', 'boolean'),
    UNREAD: col('IsUnreadByOwner', 'boolean'),
    CREATED_DATE: col('CreatedDate', 'datetime'),
    CREATED_MONTH: col('CreatedDate', 'datetime'),
    LAST_UPDATE: col('LastModifiedDate', 'datetime'),
    LEAD_ID: col('Id', 'id'),
    LAST_ACTIVITY: col('LastActivityDate', 'date'),
    JIGSAW_KEY: col('Jigsaw'),
    CLEAN_STATUS: col('CleanStatus', 'picklist'),
    ...address('', { street: 'STREET', city: 'CITY', state: 'STATE', zip: 'ZIP', country: 'COUNTRY' }, ''),
    PHONE: col('Phone', 'phone'),
    MOBILE_PHONE: col('MobilePhone', 'phone'),
    FAX: col('Fax', 'phone'),
    EMAIL: col('Email', 'email'),
    URL: col('Website', 'url'),
    EMAIL_BOUNCED_REASON: col('EmailBouncedReason'),
    EMAIL_BOUNCED_DATE: col('EmailBouncedDate', 'datetime'),
  },
  scopes: {
    user: 'OwnerId = {userId}',
    allusers: "Owner.Type = 'User'",
    queue: "Owner.Type = 'Queue'",
    org: null,
    organization: null,
  },
  params: CO,
};

const CASE_LIST: StandardReportType = {
  object: 'Case',
  objects: {
    Case: { path: '', object: 'Case' },
    Contact: { path: 'Contact.', object: 'Contact' },
    Account: { path: 'Account.', object: 'Account' },
  },
  columns: {
    ...audit(),
    OWNER: col('Owner.Name'),
    ALIAS: col('Owner.Alias'),
    SUBJECT: col('Subject'),
    CASE_NUMBER: col('CaseNumber'),
    PARENT_CASE_NUMBER: col('Parent.CaseNumber'),
    PARENT_CASE_ID: col('ParentId', 'reference'),
    STATUS: col('Status', 'picklist'),
    TYPE: col('Type', 'picklist'),
    PRIORITY: col('Priority', 'picklist'),
    ORIGIN: col('Origin', 'picklist'),
    REASON: col('Reason', 'picklist'),
    DESCRIPTION: col('Description', 'textarea'),
    CREATED_DATE: col('CreatedDate', 'datetime'),
    CREATED_DATEONLY: col('CreatedDate', 'datetime'),
    LAST_UPDATE: col('LastModifiedDate', 'datetime'),
    LAST_UPDATEONLY: col('LastModifiedDate', 'datetime'),
    CLOSED_DATE: col('ClosedDate', 'datetime'),
    CLOSED_DATEONLY: col('ClosedDate', 'datetime'),
    CLOSED: col('IsClosed', 'boolean'),
    ESCALATION_STATE: col('IsEscalated', 'boolean'),
    CASE_ID: col('Id', 'id'),
    WEBNAME: col('SuppliedName'),
    WEBCOMPANY: col('SuppliedCompany'),
    WEBEMAIL: col('SuppliedEmail', 'email'),
    WEBPHONE: col('SuppliedPhone'),
    'CONTACT.NAME': col('Contact.Name'),
    'CONTACT.ACCOUNT': col('Contact.Account.Name'),
    'CONTACT.ACCOUNT_ID': col('Contact.AccountId', 'reference'),
    TITLE: col('Contact.Title'),
    DEPARTMENT: col('Contact.Department'),
    BIRTHDATE: col('Contact.Birthdate', 'date'),
    LEAD_SOURCE: col('Contact.LeadSource', 'picklist'),
    ASSISTANT_NAME: col('Contact.AssistantName'),
    PHONE6: col('Contact.AssistantPhone', 'phone'),
    LAST_ACTIVITY: col('Contact.LastActivityDate', 'date'),
    CONTACT_DESCRIPTION: col('Contact.Description', 'textarea'),
    'CONTACT.LAST_UPDATE': col('Contact.LastModifiedDate', 'datetime'),
    'CONTACT.CREATED_DATE': col('Contact.CreatedDate', 'datetime'),
    CONTACT_ID: col('ContactId', 'reference'),
    'CONTACT.EMAIL': col('Contact.Email', 'email'),
    PHONE1: col('Contact.Phone', 'phone'),
    PHONE2: col('Contact.Fax', 'phone'),
    PHONE3: col('Contact.MobilePhone', 'phone'),
    ...address('CONTACT2', DOT_ADDRESS_KEYS, 'Contact.Mailing'),
    ...address('CONTACT', DOT_ADDRESS_KEYS, 'Contact.Other'),
    'ACCOUNT.OWNER': col('Account.Owner.Name'),
    'ACCOUNT.OWNER.ALIAS': col('Account.Owner.Alias'),
    'ACCOUNT.NAME': col('Account.Name'),
    'ACCOUNT.TYPE': col('Account.Type', 'picklist'),
    'ACCOUNT.SITE': col('Account.Site'),
    ACCOUNT_RATING: col('Account.Rating', 'picklist'),
    ACCOUNT_INDUSTRY: col('Account.Industry', 'picklist'),
    ...accountColumns('Account.'),
    ACCOUNT_ID: col('AccountId', 'reference'),
    PARENT_ACCOUNT_NAME: col('Account.Parent.Name'),
    PARENT_ID: col('Account.ParentId', 'reference'),
    ...address('ACCOUNT', DOT_ADDRESS_KEYS, 'Account.Billing'),
    ...address('ACCOUNT2', DOT_ADDRESS_KEYS, 'Account.Shipping'),
    ACCOUNT_PHONE1: col('Account.Phone', 'phone'),
    ACCOUNT_PHONE2: col('Account.Fax', 'phone'),
    URL: col('Account.Website', 'url'),
  },
  scopes: {
    user: 'OwnerId = {userId}',
    useronly: "Owner.Type = 'User'",
    queue: "Owner.Type = 'Queue'",
    organization: null,
  },
  // `units` only sets how case ages are displayed.
  params: { ...CO, units: { m: null, h: null, d: null } },
};

/** The standard report types the converter knows, keyed by the report's `reportType`. */
export const STANDARD_REPORT_TYPES: Readonly<Record<string, StandardReportType>> = {
  Opportunity: OPPORTUNITY,
  AccountList: ACCOUNT_LIST,
  ContactList: CONTACT_LIST,
  LeadList: LEAD_LIST,
  CaseList: CASE_LIST,
};
