import { z } from 'zod';
import { GateError, textResult } from '../errors.js';
import { parseNotionId } from '../notion/ids.js';
import { pageTitle, simplifyProperties, summarizeSchema, type PropertySummary } from '../notion/render.js';
import { wrapUntrusted } from '../util/wrap.js';
import type { NotionClient } from '../notion/client.js';
import { json, workspaceArg } from './common.js';
import type { ToolDef } from './gate.js';

/** 속성 구조는 보조 정보다. 읽지 못해도 조회 자체의 성공·실패를 바꾸지 않는다. */
async function readSchema(client: NotionClient, dsId: string): Promise<Record<string, PropertySummary> | undefined> {
  try {
    return summarizeSchema((await client.retrieveDataSource(dsId)).properties);
  } catch {
    return undefined;
  }
}

const shape = {
  workspace: workspaceArg,
  id: z.string().min(1).describe('database ID/URL 또는 data source ID'),
  filter: z.record(z.string(), z.unknown()).optional().describe('Notion 필터 객체(그대로 전달)'),
  sorts: z.array(z.record(z.string(), z.unknown())).optional().describe('Notion 정렬 배열(그대로 전달)'),
  cursor: z.string().optional(),
  page_size: z.number().int().min(1).max(100).optional(),
};

export const queryDataSourceTool: ToolDef<typeof shape> = {
  name: 'query_data_source',
  title: 'Notion 데이터 소스 조회',
  description:
    'data source(데이터베이스 안의 표)를 필터·정렬로 조회한다. database ID를 주면 data source가 하나일 때 그것을 쓰고, 여러 개면 목록을 알려 준다. ' +
    '첫 페이지 결과에는 속성 구조(schema: 이름·타입·선택지)가 함께 온다. 속성 이름을 모르면 filter·sorts 없이 먼저 호출한다.',
  inputSchema: shape,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  need: 'read',
  async handler(args, ctx) {
    const c = ctx!;
    const id = parseNotionId(args.id);
    let dsId = id;
    try {
      const db = await c.client.retrieveDatabase(id);
      const sources = (db.data_sources ?? []) as { id: string; name?: string }[];
      if (sources.length === 1) dsId = sources[0]!.id;
      else if (sources.length > 1) {
        throw new GateError(
          'AMBIGUOUS_DATA_SOURCE',
          `이 database에는 data source가 ${sources.length}개 있다. 하나를 골라 id로 다시 호출한다: ${sources.map((s) => `${s.name ?? '(이름 없음)'}=${s.id}`).join(', ')}`,
        );
      }
    } catch (e) {
      // database가 아니면(404) data source ID로 보고 진행한다.
      if (!(e instanceof GateError && e.code.startsWith('NOTION_404_'))) throw e;
    }
    c.audit.target_id = dsId;
    const body: Record<string, unknown> = { page_size: args.page_size ?? 50 };
    if (args.filter) body.filter = args.filter;
    if (args.sorts) body.sorts = args.sorts;
    if (args.cursor) body.start_cursor = args.cursor;
    let r;
    try {
      r = await c.client.queryDataSource(dsId, body);
    } catch (e) {
      if (!(e instanceof GateError && e.code === 'NOTION_400_validation_error')) throw e;
      const schema = await readSchema(c.client, dsId);
      if (!schema) throw e;
      // 속성 이름도 Notion에서 온 데이터라 구분자 안에 둔다.
      const listed = wrapUntrusted(json(schema), { workspace: c.alias, data_source: dsId });
      throw new GateError(e.code, `${e.message}\n이 data source의 실제 속성:\n${listed}`, e.details);
    }
    const schema = args.cursor ? undefined : await readSchema(c.client, dsId);
    const results = ((r.results ?? []) as Record<string, any>[]).map((p) => ({
      id: p.id,
      title: pageTitle(p),
      url: p.url,
      properties: simplifyProperties(p.properties),
    }));
    const out = { workspace: c.alias, data_source_id: dsId, schema, results, has_more: Boolean(r.has_more), next_cursor: r.next_cursor ?? null };
    return textResult(wrapUntrusted(json(out), { workspace: c.alias, data_source: dsId }));
  },
};
