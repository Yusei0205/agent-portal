/**
 * DynamoDB implementation of CostReviewRepository.
 *
 * Table: portal-create (DYNAMODB_TABLE_PORTAL_CREATE, default 'portal-create'), sharing the table's PK/SK and no index:
 *   PK=CRPROJ#<projectId>  SK=CR#<id>                  → a cost review
 *   PK=CR#<id>             SK=CRVER#<version, padded>  → one version (the spec as JSON, at most 300 KB: see cost-review-spec.ts)
 */

import { PutItemCommand, GetItemCommand, QueryCommand, UpdateItemCommand, DeleteItemCommand } from '@aws-sdk/client-dynamodb';
import type { AttributeValue, DynamoDBClient, QueryCommandInput } from '@aws-sdk/client-dynamodb';
import { getDynamoDbClient, marshalItem, getString, getNumber, type JsVal } from './dynamo-client.ts';
import type {
  CostReviewRepository,
  CostReviewRecord,
  CostReviewVersionRecord,
  CreateCostReviewInput,
  CostReviewUpdate,
} from './cost-reviews-data.ts';
import type { Verification } from '../evidence-verify.ts';

const KEY_ATTRS = new Set(['PK', 'SK']);

function itemToCostReview(item: Record<string, AttributeValue>): CostReviewRecord {
  return {
    id:                  getString(item, 'id') ?? '',
    project_id:          getString(item, 'project_id') ?? '',
    title:               getString(item, 'title') ?? '',
    slug:                getString(item, 'slug') ?? '',
    repo_ids:            getString(item, 'repo_ids') ?? '[]',
    inputs:              getString(item, 'inputs') ?? '{}',
    doc_ids:             getString(item, 'doc_ids') ?? '[]',
    status:              getString(item, 'status') ?? '',
    error:               getString(item, 'error'),
    version:             getNumber(item, 'version'),
    stats:               getString(item, 'stats') ?? '{}',
    pending_workflow_id: getString(item, 'pending_workflow_id'),
    workflow_id:         getString(item, 'workflow_id'),
    lead_agent:          getString(item, 'lead_agent') ?? '',
    attachment_ids:      getString(item, 'attachment_ids') ?? '[]',
    created_by:          getString(item, 'created_by'),
    created_at:          getString(item, 'created_at') ?? '',
    updated_at:          getString(item, 'updated_at') ?? '',
  };
}

function itemToVersion(item: Record<string, AttributeValue>): CostReviewVersionRecord {
  return {
    review_id: getString(item, 'review_id') ?? '',
    version:      getNumber(item, 'version'),
    spec:         getString(item, 'spec') ?? '{}',
    inputs:       getString(item, 'inputs') ?? '{}',
    source:       getString(item, 'source') ?? 'agent',
    workflow_id:  getString(item, 'workflow_id'),
    run_id:       getString(item, 'run_id'),
    verification: getString(item, 'verification'),
    created_by:   getString(item, 'created_by'),
    created_at:   getString(item, 'created_at') ?? '',
  };
}

export class DynamoDbCostReviewRepository implements CostReviewRepository {
  private readonly client: DynamoDBClient;
  private readonly tableName: string;

  constructor(opts?: { client?: DynamoDBClient; tableName?: string }) {
    this.client    = opts?.client    ?? getDynamoDbClient();
    this.tableName = opts?.tableName ?? process.env.DYNAMODB_TABLE_PORTAL_CREATE ?? 'portal-create';
  }

  private projPk(projectId: string): string { return `CRPROJ#${projectId}`; }
  private sk(id: string): string { return `CR#${id}`; }
  private verPk(id: string): string { return `CR#${id}`; }
  private verSk(version: number): string { return `CRVER#${String(version).padStart(8, '0')}`; }

  /** Every page of a query (a version can be large, so a partition can span pages). */
  private async queryAll(input: Omit<QueryCommandInput, 'TableName'>): Promise<Record<string, AttributeValue>[]> {
    const out: Record<string, AttributeValue>[] = [];
    let start: Record<string, AttributeValue> | undefined;
    do {
      const resp = await this.client.send(new QueryCommand({ TableName: this.tableName, ...input, ExclusiveStartKey: start }));
      out.push(...(resp.Items ?? []));
      start = resp.LastEvaluatedKey;
    } while (start);
    return out;
  }

  async create(input: CreateCostReviewInput): Promise<CostReviewRecord> {
    const rec: CostReviewRecord = { ...input, version: 0, stats: '{}', pending_workflow_id: null, workflow_id: null };
    await this.client.send(new PutItemCommand({
      TableName: this.tableName,
      Item: marshalItem({ PK: this.projPk(input.project_id), SK: this.sk(input.id), ...rec } as Record<string, JsVal>),
      ConditionExpression: 'attribute_not_exists(PK)',
    }));
    return rec;
  }

  async getByProjectAndId(projectId: string, id: string): Promise<CostReviewRecord | null> {
    const resp = await this.client.send(new GetItemCommand({
      TableName: this.tableName,
      Key: marshalItem({ PK: this.projPk(projectId), SK: this.sk(id) }),
    }));
    return resp.Item ? itemToCostReview(resp.Item) : null;
  }

  async slugExists(projectId: string, slug: string): Promise<boolean> {
    return (await this.listByProject(projectId)).some((b) => b.slug === slug);
  }

  async listByProject(projectId: string): Promise<CostReviewRecord[]> {
    const items = await this.queryAll({
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: marshalItem({ ':pk': this.projPk(projectId), ':sk': 'CR#' }),
    });
    return items.map(itemToCostReview).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }

  async update(projectId: string, id: string, fields: CostReviewUpdate): Promise<void> {
    const sets: string[] = [];
    const names: Record<string, string> = {};
    const vals: Record<string, JsVal> = {};
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined || KEY_ATTRS.has(k)) continue;
      names[`#${k}`] = k;
      vals[`:${k}`] = v as JsVal;
      sets.push(`#${k} = :${k}`);
    }
    if (!sets.length) return;
    try {
      await this.client.send(new UpdateItemCommand({
        TableName: this.tableName,
        Key: marshalItem({ PK: this.projPk(projectId), SK: this.sk(id) }),
        UpdateExpression: `SET ${sets.join(', ')}`,
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: marshalItem(vals),
      }));
    } catch (e) {
      // Like the SQLite version: updating a cost review that was deleted meanwhile does nothing.
      if ((e as { name?: string }).name !== 'ConditionalCheckFailedException') throw e;
    }
  }

  async delete(projectId: string, id: string): Promise<void> {
    const versions = await this.queryAll({
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: marshalItem({ ':pk': this.verPk(id), ':sk': 'CRVER#' }),
      ProjectionExpression: 'PK, SK',
    });
    for (const v of versions) {
      await this.client.send(new DeleteItemCommand({ TableName: this.tableName, Key: { PK: v.PK, SK: v.SK } }));
    }
    await this.client.send(new DeleteItemCommand({
      TableName: this.tableName,
      Key: marshalItem({ PK: this.projPk(projectId), SK: this.sk(id) }),
    }));
  }

  async createVersion(input: CostReviewVersionRecord): Promise<CostReviewVersionRecord> {
    await this.client.send(new PutItemCommand({
      TableName: this.tableName,
      Item: marshalItem({ PK: this.verPk(input.review_id), SK: this.verSk(input.version), ...input } as Record<string, JsVal>),
    }));
    return { ...input };
  }

  async getLatestVersion(reviewId: string): Promise<CostReviewVersionRecord | null> {
    const resp = await this.client.send(new QueryCommand({
      TableName: this.tableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: marshalItem({ ':pk': this.verPk(reviewId), ':sk': 'CRVER#' }),
      ScanIndexForward: false,
      Limit: 1,
    }));
    const item = resp.Items?.[0];
    return item ? itemToVersion(item) : null;
  }

  async listVersions(reviewId: string): Promise<CostReviewVersionRecord[]> {
    const items = await this.queryAll({
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: marshalItem({ ':pk': this.verPk(reviewId), ':sk': 'CRVER#' }),
      ScanIndexForward: false,
    });
    return items.map(itemToVersion);
  }

  async getVersionByNumber(reviewId: string, version: number): Promise<CostReviewVersionRecord | null> {
    const resp = await this.client.send(new GetItemCommand({
      TableName: this.tableName,
      Key: marshalItem({ PK: this.verPk(reviewId), SK: this.verSk(version) }),
    }));
    return resp.Item ? itemToVersion(resp.Item) : null;
  }

  async setVersionVerification(reviewId: string, version: number, v: Record<string, Verification>, spec?: string): Promise<void> {
    await this.client.send(new UpdateItemCommand({
      TableName: this.tableName,
      Key: marshalItem({ PK: this.verPk(reviewId), SK: this.verSk(version) }),
      UpdateExpression: spec === undefined ? 'SET #verification = :verification' : 'SET #verification = :verification, #spec = :spec',
      ExpressionAttributeNames: { '#verification': 'verification', ...(spec === undefined ? {} : { '#spec': 'spec' }) },
      ExpressionAttributeValues: marshalItem({ ':verification': JSON.stringify(v), ...(spec === undefined ? {} : { ':spec': spec }) }),
    }));
  }
}
