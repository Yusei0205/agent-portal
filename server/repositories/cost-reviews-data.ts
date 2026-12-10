/**
 * Repository interface for cost & architecture reviews and their versions (see cost-reviews.ts).
 *
 * SQLite: tables cost_reviews and cost_review_versions (db.ts ensureCostReviewSchema).
 * DynamoDB table: portal-create (DYNAMODB_TABLE_PORTAL_CREATE, default 'portal-create'), no index of its own:
 *   PK=CRPROJ#<projectId>  SK=CR#<id>                  → a cost review
 *   PK=CR#<id>             SK=CRVER#<version, padded>  → one version (the whole spec as JSON)
 * Listing a project's cost reviews is a query on its partition, so the table needs no new GSI.
 */

import { SqliteCostReviewRepository } from './cost-reviews-data-sqlite.ts';
import { usesDynamoDb } from './backend.ts';
import type { Verification } from '../evidence-verify.ts';

export interface CostReviewRecord {
  id: string;
  project_id: string;
  title: string;
  slug: string;
  repo_ids: string;
  /** JSON of { workload, region, useAwsAccount, allowCostExplorer, docIds }. */
  inputs: string;
  doc_ids: string;
  status: string;
  error: string | null;
  version: number;
  stats: string;
  pending_workflow_id: string | null;
  workflow_id: string | null;
  lead_agent: string;
  attachment_ids: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CostReviewVersionRecord {
  review_id: string;
  version: number;
  /** The derived review (see cost-review-spec.ts) as JSON. */
  spec: string;
  inputs: string;
  source: string;
  workflow_id: string | null;
  run_id: string | null;
  /** JSON of Record<findingId, Verification> (evidence-verify.ts), or null when never verified. */
  verification: string | null;
  created_by: string | null;
  created_at: string;
}

export type CreateCostReviewInput = Omit<CostReviewRecord, 'version' | 'stats' | 'pending_workflow_id' | 'workflow_id'>;
export type CostReviewUpdate = Partial<Omit<CostReviewRecord, 'id' | 'project_id' | 'created_by' | 'created_at'>>;

export interface CostReviewRepository {
  create(input: CreateCostReviewInput): Promise<CostReviewRecord>;
  getByProjectAndId(projectId: string, id: string): Promise<CostReviewRecord | null>;
  slugExists(projectId: string, slug: string): Promise<boolean>;
  listByProject(projectId: string): Promise<CostReviewRecord[]>;
  update(projectId: string, id: string, fields: CostReviewUpdate): Promise<void>;
  /** Removes the cost review and all of its versions. */
  delete(projectId: string, id: string): Promise<void>;

  createVersion(input: CostReviewVersionRecord): Promise<CostReviewVersionRecord>;
  getLatestVersion(reviewId: string): Promise<CostReviewVersionRecord | null>;
  /** Newest first. */
  listVersions(reviewId: string): Promise<CostReviewVersionRecord[]>;
  getVersionByNumber(reviewId: string, version: number): Promise<CostReviewVersionRecord | null>;
  /** `spec` (JSON), when given, replaces the version's spec too (a Re-check re-pinned a citation). */
  setVersionVerification(reviewId: string, version: number, v: Record<string, Verification>, spec?: string): Promise<void>;
}

let _instance: CostReviewRepository | null = null;

export async function initCostReviewRepository(): Promise<void> {
  if (_instance) return;
  if (usesDynamoDb()) {
    const { DynamoDbCostReviewRepository } = await import('./cost-reviews-data-dynamodb.ts');
    _instance = new DynamoDbCostReviewRepository();
  } else {
    _instance = new SqliteCostReviewRepository();
  }
}

export function getCostReviewRepository(): CostReviewRepository {
  if (!_instance) _instance = new SqliteCostReviewRepository();
  return _instance;
}

export function setCostReviewRepository(repo: CostReviewRepository): void { _instance = repo; }
export function clearCostReviewRepository(): void { _instance = null; }
