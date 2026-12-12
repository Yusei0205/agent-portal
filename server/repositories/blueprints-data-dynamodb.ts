/**
 * DynamoDB implementation of BlueprintRepository.
 *
 * Table: portal-create (DYNAMODB_TABLE_PORTAL_CREATE, default 'portal-create'), sharing the table's PK/SK and no index:
 *   PK=BPPROJ#<projectId>  SK=BP#<id>                  → a blueprint
 *   PK=BP#<id>             SK=BPVER#<version, padded>  → one version (the spec as JSON, at most 300 KB: see blueprint-spec.ts)
 */

import { PutItemCommand, GetItemCommand, QueryCommand, UpdateItemCommand, DeleteItemCommand } from '@aws-sdk/client-dynamodb';
import type { AttributeValue, DynamoDBClient, QueryCommandInput } from '@aws-sdk/client-dynamodb';
import { getDynamoDbClient, marshalItem, getString, getNumber, type JsVal } from './dynamo-client.ts';
import type {
  BlueprintRepository,
  BlueprintRecord,
  BlueprintVersionRecord,
  CreateBlueprintInput,
  BlueprintUpdate,
} from './blueprints-data.ts';

const KEY_ATTRS = new Set(['PK', 'SK']);

function itemToBlueprint(item: Record<string, AttributeValue>): BlueprintRecord {
  return {
    id:                  getString(item, 'id') ?? '',
    project_id:          getString(item, 'project_id') ?? '',
    title:               getString(item, 'title') ?? '',
    slug:                getString(item, 'slug') ?? '',
    mode:                getString(item, 'mode') ?? 'revisit',
    brief:               getString(item, 'brief') ?? '',
    repo_ids:            getString(item, 'repo_ids') ?? '[]',
    status:              getString(item, 'status') ?? '',
    error:               getString(item, 'error'),
    version:             getNumber(item, 'version'),
    stats:               getString(item, 'stats') ?? '{}',
    pending_workflow_id: getString(item, 'pending_workflow_id'),
    workflow_id:         getString(item, 'workflow_id'),
    lead_agent:          getString(item, 'lead_agent') ?? '',
    trust_tools:         getNumber(item, 'trust_tools'),
    attachment_ids:      getString(item, 'attachment_ids') ?? '[]',
    created_by:          getString(item, 'created_by'),
    created_at:          getString(item, 'created_at') ?? '',
    updated_at:          getString(item, 'updated_at') ?? '',
  };
}

function itemToVersion(item: Record<string, AttributeValue>): BlueprintVersionRecord {
  return {
    blueprint_id: getString(item, 'blueprint_id') ?? '',
    version:      getNumber(item, 'version'),
    spec:         getString(item, 'spec') ?? '{}',
    source:       getString(item, 'source') ?? 'agent',
    workflow_id:  getString(item, 'workflow_id'),
    run_id:       getString(item, 'run_id'),
    created_by:   getString(item, 'created_by'),
    created_at:   getString(item, 'created_at') ?? '',
  };
}

export class DynamoDbBlueprintRepository implements BlueprintRepository {
  private readonly client: DynamoDBClient;
  private readonly tableName: string;

  constructor(opts?: { client?: DynamoDBClient; tableName?: string }) {
    this.client    = opts?.client    ?? getDynamoDbClient();
    this.tableName = opts?.tableName ?? process.env.DYNAMODB_TABLE_PORTAL_CREATE ?? 'portal-create';
  }

  private projPk(projectId: string): string { return `BPPROJ#${projectId}`; }
  private sk(id: string): string { return `BP#${id}`; }
  private verPk(id: string): string { return `BP#${id}`; }
  private verSk(version: number): string { return `BPVER#${String(version).padStart(8, '0')}`; }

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

  async create(input: CreateBlueprintInput): Promise<BlueprintRecord> {
    const rec: BlueprintRecord = { ...input, version: 0, stats: '{}', pending_workflow_id: null, workflow_id: null };
    await this.client.send(new PutItemCommand({
      TableName: this.tableName,
      Item: marshalItem({ PK: this.projPk(input.project_id), SK: this.sk(input.id), ...rec } as Record<string, JsVal>),
      ConditionExpression: 'attribute_not_exists(PK)',
    }));
    return rec;
  }

  async getByProjectAndId(projectId: string, id: string): Promise<BlueprintRecord | null> {
    const resp = await this.client.send(new GetItemCommand({
      TableName: this.tableName,
      Key: marshalItem({ PK: this.projPk(projectId), SK: this.sk(id) }),
    }));
    return resp.Item ? itemToBlueprint(resp.Item) : null;
  }

  async slugExists(projectId: string, slug: string): Promise<boolean> {
    return (await this.listByProject(projectId)).some((b) => b.slug === slug);
  }

  async listByProject(projectId: string): Promise<BlueprintRecord[]> {
    const items = await this.queryAll({
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: marshalItem({ ':pk': this.projPk(projectId), ':sk': 'BP#' }),
    });
    return items.map(itemToBlueprint).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }

  async update(projectId: string, id: string, fields: BlueprintUpdate): Promise<void> {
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
      // Like the SQLite version: updating a blueprint that was deleted meanwhile does nothing.
      if ((e as { name?: string }).name !== 'ConditionalCheckFailedException') throw e;
    }
  }

  async delete(projectId: string, id: string): Promise<void> {
    const versions = await this.queryAll({
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: marshalItem({ ':pk': this.verPk(id), ':sk': 'BPVER#' }),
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

  async createVersion(input: BlueprintVersionRecord): Promise<BlueprintVersionRecord> {
    await this.client.send(new PutItemCommand({
      TableName: this.tableName,
      Item: marshalItem({ PK: this.verPk(input.blueprint_id), SK: this.verSk(input.version), ...input } as Record<string, JsVal>),
    }));
    return { ...input };
  }

  async getLatestVersion(blueprintId: string): Promise<BlueprintVersionRecord | null> {
    const resp = await this.client.send(new QueryCommand({
      TableName: this.tableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: marshalItem({ ':pk': this.verPk(blueprintId), ':sk': 'BPVER#' }),
      ScanIndexForward: false,
      Limit: 1,
    }));
    const item = resp.Items?.[0];
    return item ? itemToVersion(item) : null;
  }

  async listVersions(blueprintId: string): Promise<BlueprintVersionRecord[]> {
    const items = await this.queryAll({
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: marshalItem({ ':pk': this.verPk(blueprintId), ':sk': 'BPVER#' }),
      ScanIndexForward: false,
    });
    return items.map(itemToVersion);
  }

  async getVersionByNumber(blueprintId: string, version: number): Promise<BlueprintVersionRecord | null> {
    const resp = await this.client.send(new GetItemCommand({
      TableName: this.tableName,
      Key: marshalItem({ PK: this.verPk(blueprintId), SK: this.verSk(version) }),
    }));
    return resp.Item ? itemToVersion(resp.Item) : null;
  }
}
