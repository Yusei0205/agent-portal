/**
 * SQLite implementation of BlueprintRepository.
 */

import { one, all, run as dbRun, insert, update } from '../db.ts';
import type { DbParam, Row } from '../db.ts';
import type {
  BlueprintRepository,
  BlueprintRecord,
  BlueprintVersionRecord,
  CreateBlueprintInput,
  BlueprintUpdate,
} from './blueprints-data.ts';

const optStr = (v: unknown): string | null => (v != null ? String(v) : null);

function toBlueprint(row: Row): BlueprintRecord {
  return {
    id:                  String(row.id),
    project_id:          String(row.project_id),
    title:               String(row.title ?? ''),
    slug:                String(row.slug ?? ''),
    mode:                String(row.mode ?? 'revisit'),
    brief:               String(row.brief ?? ''),
    repo_ids:            String(row.repo_ids ?? '[]'),
    status:              String(row.status ?? ''),
    error:               optStr(row.error),
    version:             Number(row.version ?? 0),
    stats:               String(row.stats ?? '{}'),
    pending_workflow_id: optStr(row.pending_workflow_id),
    workflow_id:         optStr(row.workflow_id),
    lead_agent:          String(row.lead_agent ?? ''),
    trust_tools:         Number(row.trust_tools ?? 0),
    attachment_ids:      String(row.attachment_ids ?? '[]'),
    created_by:          optStr(row.created_by),
    created_at:          String(row.created_at ?? ''),
    updated_at:          String(row.updated_at ?? ''),
  };
}

function toVersion(row: Row): BlueprintVersionRecord {
  return {
    blueprint_id: String(row.blueprint_id),
    version:      Number(row.version ?? 0),
    spec:         String(row.spec ?? '{}'),
    source:       String(row.source ?? 'agent'),
    workflow_id:  optStr(row.workflow_id),
    run_id:       optStr(row.run_id),
    created_by:   optStr(row.created_by),
    created_at:   String(row.created_at ?? ''),
  };
}

export class SqliteBlueprintRepository implements BlueprintRepository {
  async create(input: CreateBlueprintInput): Promise<BlueprintRecord> {
    insert('blueprints', {
      ...input,
      version: 0,
      stats: '{}',
      pending_workflow_id: null,
      workflow_id: null,
    } as Record<string, DbParam>);
    return toBlueprint(one<Row>('SELECT * FROM blueprints WHERE id = ?', input.id)!);
  }

  async getByProjectAndId(projectId: string, id: string): Promise<BlueprintRecord | null> {
    const row = one<Row>('SELECT * FROM blueprints WHERE project_id = ? AND id = ?', projectId, id);
    return row ? toBlueprint(row) : null;
  }

  async slugExists(projectId: string, slug: string): Promise<boolean> {
    return !!one<Row>('SELECT 1 FROM blueprints WHERE project_id = ? AND slug = ?', projectId, slug);
  }

  async listByProject(projectId: string): Promise<BlueprintRecord[]> {
    return all<Row>('SELECT * FROM blueprints WHERE project_id = ? ORDER BY updated_at DESC', projectId).map(toBlueprint);
  }

  async update(projectId: string, id: string, fields: BlueprintUpdate): Promise<void> {
    const dbFields: Record<string, DbParam> = {};
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) dbFields[k] = v as DbParam;
    if (!Object.keys(dbFields).length) return;
    if (!(await this.getByProjectAndId(projectId, id))) return;
    update('blueprints', id, dbFields);
  }

  async delete(projectId: string, id: string): Promise<void> {
    dbRun('DELETE FROM blueprint_versions WHERE blueprint_id IN (SELECT id FROM blueprints WHERE project_id = ? AND id = ?)', projectId, id);
    dbRun('DELETE FROM blueprints WHERE project_id = ? AND id = ?', projectId, id);
  }

  async createVersion(input: BlueprintVersionRecord): Promise<BlueprintVersionRecord> {
    insert('blueprint_versions', { ...input } as Record<string, DbParam>);
    return toVersion(one<Row>('SELECT * FROM blueprint_versions WHERE blueprint_id = ? AND version = ?', input.blueprint_id, input.version)!);
  }

  async getLatestVersion(blueprintId: string): Promise<BlueprintVersionRecord | null> {
    const row = one<Row>('SELECT * FROM blueprint_versions WHERE blueprint_id = ? ORDER BY version DESC LIMIT 1', blueprintId);
    return row ? toVersion(row) : null;
  }

  async listVersions(blueprintId: string): Promise<BlueprintVersionRecord[]> {
    return all<Row>('SELECT * FROM blueprint_versions WHERE blueprint_id = ? ORDER BY version DESC', blueprintId).map(toVersion);
  }

  async getVersionByNumber(blueprintId: string, version: number): Promise<BlueprintVersionRecord | null> {
    const row = one<Row>('SELECT * FROM blueprint_versions WHERE blueprint_id = ? AND version = ?', blueprintId, version);
    return row ? toVersion(row) : null;
  }
}
