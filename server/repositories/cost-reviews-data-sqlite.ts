/**
 * SQLite implementation of CostReviewRepository.
 */

import { one, all, run as dbRun, insert, update } from '../db.ts';
import type { DbParam, Row } from '../db.ts';
import type {
  CostReviewRepository,
  CostReviewRecord,
  CostReviewVersionRecord,
  CreateCostReviewInput,
  CostReviewUpdate,
} from './cost-reviews-data.ts';
import type { Verification } from '../evidence-verify.ts';

const optStr = (v: unknown): string | null => (v != null ? String(v) : null);

function toCostReview(row: Row): CostReviewRecord {
  return {
    id:                  String(row.id),
    project_id:          String(row.project_id),
    title:               String(row.title ?? ''),
    slug:                String(row.slug ?? ''),
    repo_ids:            String(row.repo_ids ?? '[]'),
    inputs:              String(row.inputs ?? '{}'),
    doc_ids:             String(row.doc_ids ?? '[]'),
    status:              String(row.status ?? ''),
    error:               optStr(row.error),
    version:             Number(row.version ?? 0),
    stats:               String(row.stats ?? '{}'),
    pending_workflow_id: optStr(row.pending_workflow_id),
    workflow_id:         optStr(row.workflow_id),
    lead_agent:          String(row.lead_agent ?? ''),
    attachment_ids:      String(row.attachment_ids ?? '[]'),
    created_by:          optStr(row.created_by),
    created_at:          String(row.created_at ?? ''),
    updated_at:          String(row.updated_at ?? ''),
  };
}

function toVersion(row: Row): CostReviewVersionRecord {
  return {
    review_id: String(row.review_id),
    version:      Number(row.version ?? 0),
    spec:         String(row.spec ?? '{}'),
    inputs:       String(row.inputs ?? '{}'),
    source:       String(row.source ?? 'agent'),
    workflow_id:  optStr(row.workflow_id),
    run_id:       optStr(row.run_id),
    verification: optStr(row.verification),
    created_by:   optStr(row.created_by),
    created_at:   String(row.created_at ?? ''),
  };
}

export class SqliteCostReviewRepository implements CostReviewRepository {
  async create(input: CreateCostReviewInput): Promise<CostReviewRecord> {
    insert('cost_reviews', {
      ...input,
      version: 0,
      stats: '{}',
      pending_workflow_id: null,
      workflow_id: null,
    } as Record<string, DbParam>);
    return toCostReview(one<Row>('SELECT * FROM cost_reviews WHERE id = ?', input.id)!);
  }

  async getByProjectAndId(projectId: string, id: string): Promise<CostReviewRecord | null> {
    const row = one<Row>('SELECT * FROM cost_reviews WHERE project_id = ? AND id = ?', projectId, id);
    return row ? toCostReview(row) : null;
  }

  async slugExists(projectId: string, slug: string): Promise<boolean> {
    return !!one<Row>('SELECT 1 FROM cost_reviews WHERE project_id = ? AND slug = ?', projectId, slug);
  }

  async listByProject(projectId: string): Promise<CostReviewRecord[]> {
    return all<Row>('SELECT * FROM cost_reviews WHERE project_id = ? ORDER BY updated_at DESC', projectId).map(toCostReview);
  }

  async update(projectId: string, id: string, fields: CostReviewUpdate): Promise<void> {
    const dbFields: Record<string, DbParam> = {};
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) dbFields[k] = v as DbParam;
    if (!Object.keys(dbFields).length) return;
    if (!(await this.getByProjectAndId(projectId, id))) return;
    update('cost_reviews', id, dbFields);
  }

  async delete(projectId: string, id: string): Promise<void> {
    dbRun('DELETE FROM cost_review_versions WHERE review_id IN (SELECT id FROM cost_reviews WHERE project_id = ? AND id = ?)', projectId, id);
    dbRun('DELETE FROM cost_reviews WHERE project_id = ? AND id = ?', projectId, id);
  }

  async createVersion(input: CostReviewVersionRecord): Promise<CostReviewVersionRecord> {
    insert('cost_review_versions', { ...input } as Record<string, DbParam>);
    return toVersion(one<Row>('SELECT * FROM cost_review_versions WHERE review_id = ? AND version = ?', input.review_id, input.version)!);
  }

  async getLatestVersion(reviewId: string): Promise<CostReviewVersionRecord | null> {
    const row = one<Row>('SELECT * FROM cost_review_versions WHERE review_id = ? ORDER BY version DESC LIMIT 1', reviewId);
    return row ? toVersion(row) : null;
  }

  async listVersions(reviewId: string): Promise<CostReviewVersionRecord[]> {
    return all<Row>('SELECT * FROM cost_review_versions WHERE review_id = ? ORDER BY version DESC', reviewId).map(toVersion);
  }

  async getVersionByNumber(reviewId: string, version: number): Promise<CostReviewVersionRecord | null> {
    const row = one<Row>('SELECT * FROM cost_review_versions WHERE review_id = ? AND version = ?', reviewId, version);
    return row ? toVersion(row) : null;
  }

  async setVersionVerification(reviewId: string, version: number, v: Record<string, Verification>, spec?: string): Promise<void> {
    dbRun('UPDATE cost_review_versions SET verification = ?, spec = COALESCE(?, spec) WHERE review_id = ? AND version = ?', JSON.stringify(v), spec ?? null, reviewId, version);
  }
}
