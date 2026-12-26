/**
 * Repository interface for blueprints and their versions (see blueprints.ts).
 *
 * SQLite: tables blueprints and blueprint_versions (db.ts ensureBlueprintSchema).
 * DynamoDB table: portal-create (DYNAMODB_TABLE_PORTAL_CREATE, default 'portal-create'), no index of its own:
 *   PK=BPPROJ#<projectId>  SK=BP#<id>                  → a blueprint
 *   PK=BP#<id>             SK=BPVER#<version, padded>  → one version (the whole spec as JSON)
 * Listing a project's blueprints is a query on its partition, so the table needs no new GSI.
 */

import { SqliteBlueprintRepository } from './blueprints-data-sqlite.ts';
import { usesDynamoDb } from './backend.ts';

export interface BlueprintRecord {
  id: string;
  project_id: string;
  title: string;
  slug: string;
  mode: string;
  brief: string;
  repo_ids: string;
  status: string;
  error: string | null;
  version: number;
  stats: string;
  pending_workflow_id: string | null;
  workflow_id: string | null;
  lead_agent: string;
  trust_tools: number;
  attachment_ids: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BlueprintVersionRecord {
  blueprint_id: string;
  version: number;
  spec: string;
  source: string;
  workflow_id: string | null;
  run_id: string | null;
  created_by: string | null;
  created_at: string;
}

export type CreateBlueprintInput = Omit<BlueprintRecord, 'version' | 'stats' | 'pending_workflow_id' | 'workflow_id'>;
export type BlueprintUpdate = Partial<Omit<BlueprintRecord, 'id' | 'project_id' | 'created_by' | 'created_at'>>;

export interface BlueprintRepository {
  create(input: CreateBlueprintInput): Promise<BlueprintRecord>;
  getByProjectAndId(projectId: string, id: string): Promise<BlueprintRecord | null>;
  slugExists(projectId: string, slug: string): Promise<boolean>;
  listByProject(projectId: string): Promise<BlueprintRecord[]>;
  update(projectId: string, id: string, fields: BlueprintUpdate): Promise<void>;
  /** Removes the blueprint and all of its versions. */
  delete(projectId: string, id: string): Promise<void>;

  createVersion(input: BlueprintVersionRecord): Promise<BlueprintVersionRecord>;
  getLatestVersion(blueprintId: string): Promise<BlueprintVersionRecord | null>;
  /** Newest first. */
  listVersions(blueprintId: string): Promise<BlueprintVersionRecord[]>;
  getVersionByNumber(blueprintId: string, version: number): Promise<BlueprintVersionRecord | null>;
}

let _instance: BlueprintRepository | null = null;

export async function initBlueprintRepository(): Promise<void> {
  if (_instance) return;
  if (usesDynamoDb()) {
    const { DynamoDbBlueprintRepository } = await import('./blueprints-data-dynamodb.ts');
    _instance = new DynamoDbBlueprintRepository();
  } else {
    _instance = new SqliteBlueprintRepository();
  }
}

export function getBlueprintRepository(): BlueprintRepository {
  if (!_instance) _instance = new SqliteBlueprintRepository();
  return _instance;
}

export function setBlueprintRepository(repo: BlueprintRepository): void { _instance = repo; }
export function clearBlueprintRepository(): void { _instance = null; }
