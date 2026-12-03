import type { Json, Me, NotionClient, Position } from '../../src/notion/client.js';
import { GateError } from '../../src/errors.js';
import { WS_A } from './fake.js';

export interface Call {
  m: string;
  args: unknown[];
}

/** 메모리 안의 가짜 Notion. 페이지·DB·data source 몇 개만 흉내 낸다. */
export class FakeClient implements NotionClient {
  calls: Call[] = [];
  meValue: Me = { botId: 'bot', workspaceId: WS_A, workspaceName: 'Test WS', ownerType: 'workspace' };
  pages = new Map<string, Json>();
  databases = new Map<string, Json>();
  dataSources = new Map<string, Json>();
  markdown = new Map<string, Json | GateError>();
  failAppendAt?: number; // n번째(1부터) append 호출을 실패시킨다
  queryError?: GateError;
  appendCount = 0;

  private rec(m: string, ...args: unknown[]) {
    this.calls.push({ m, args });
  }
  writes() {
    return this.calls.filter((c) => ['createPage', 'appendChildren', 'updatePage'].includes(c.m));
  }
  async me() {
    this.rec('me');
    return this.meValue;
  }
  async search(body: Json) {
    this.rec('search', body);
    return { results: [...this.pages.values()], has_more: false, next_cursor: null };
  }
  async getPage(id: string) {
    this.rec('getPage', id);
    const p = this.pages.get(id);
    if (!p) throw new GateError('NOTION_404_object_not_found', 'not found');
    return p;
  }
  async getPageMarkdown(id: string) {
    this.rec('getPageMarkdown', id);
    const m = this.markdown.get(id);
    if (m instanceof GateError) throw m;
    return m ?? { object: 'page_markdown', id, markdown: '', truncated: false, unknown_block_ids: [] };
  }
  async getBlockChildren(id: string) {
    this.rec('getBlockChildren', id);
    return { results: [{ id: 'b1', type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'fallback text' }] } }], has_more: false };
  }
  async retrieveDatabase(id: string) {
    this.rec('retrieveDatabase', id);
    const d = this.databases.get(id);
    if (!d) throw new GateError('NOTION_404_object_not_found', 'not found');
    return d;
  }
  async retrieveDataSource(id: string) {
    this.rec('retrieveDataSource', id);
    const d = this.dataSources.get(id);
    if (!d) throw new GateError('NOTION_404_object_not_found', 'not found');
    return d;
  }
  async queryDataSource(id: string, body: Json) {
    this.rec('queryDataSource', id, body);
    if (this.queryError) throw this.queryError;
    return { results: [], has_more: false, next_cursor: null };
  }
  async createPage(body: Json) {
    this.rec('createPage', body);
    return { id: 'new-page-id', url: 'https://www.notion.so/new' };
  }
  async appendChildren(id: string, children: Json[], position?: Position) {
    this.rec('appendChildren', id, children, position);
    this.appendCount++;
    if (this.failAppendAt === this.appendCount) throw new GateError('WRITE_UNCERTAIN', 'boom');
    return { results: children.map((_, i) => ({ id: `blk-${this.appendCount}-${i}` })) };
  }
  async updatePage(id: string, body: Json) {
    this.rec('updatePage', id, body);
    return { id, url: 'https://www.notion.so/x', properties: this.pages.get(id)?.properties };
  }
}

export function page(id: string, title: string, parentId: string, extra: Json = {}): Json {
  return {
    object: 'page',
    id,
    url: `https://www.notion.so/${id.replace(/-/g, '')}`,
    parent: { type: 'page_id', page_id: parentId },
    in_trash: false,
    properties: { title: { type: 'title', title: [{ plain_text: title }] } },
    ...extra,
  };
}
