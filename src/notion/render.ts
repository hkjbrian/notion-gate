// Notion 객체 요약·rich text 분할·블록 변환 도우미. 자체 블록→마크다운 변환기는 만들지 않는다(공식 /markdown 사용).
import { GateError } from '../errors.js';
import type { Json } from './client.js';

export const RICH_TEXT_MAX = 2000; // text.content 최대 문자 수(문서 확인)
export const ARRAY_MAX = 100; // 블록·rich text 배열 최대 길이(문서 확인)

export function plainText(rich: unknown): string {
  if (!Array.isArray(rich)) return '';
  return rich.map((r: Json) => (typeof r?.plain_text === 'string' ? r.plain_text : (r?.text?.content ?? ''))).join('');
}

export function pageTitle(page: Json): string {
  for (const p of Object.values((page?.properties ?? {}) as Record<string, Json>)) {
    if (p?.type === 'title') return plainText(p.title);
  }
  return '';
}

export function objectTitle(o: Json): string {
  if (o?.object === 'page') return pageTitle(o);
  if (Array.isArray(o?.title)) return plainText(o.title);
  return '';
}

export function parentOf(o: Json): { type: string; id?: string } | undefined {
  const p = o?.parent;
  if (!p || typeof p.type !== 'string') return undefined;
  const id = p[p.type];
  return { type: p.type, id: typeof id === 'string' ? id : undefined };
}

type Simple = string | number | boolean | null | string[];

/** 속성 값을 사람이 읽을 수 있는 짧은 값으로 바꾼다. 모르는 타입은 type 이름만 남긴다. */
export function simplifyProperty(p: Json): Simple {
  switch (p?.type) {
    case 'title':
    case 'rich_text':
      return plainText(p[p.type]);
    case 'number':
      return p.number ?? null;
    case 'checkbox':
      return Boolean(p.checkbox);
    case 'select':
    case 'status':
      return p[p.type]?.name ?? null;
    case 'multi_select':
      return (p.multi_select ?? []).map((o: Json) => String(o.name));
    case 'date':
      return p.date ? (p.date.end ? `${p.date.start} → ${p.date.end}` : String(p.date.start)) : null;
    case 'url':
    case 'email':
    case 'phone_number':
    case 'created_time':
    case 'last_edited_time':
      return p[p.type] ?? null;
    case 'people':
      return (p.people ?? []).map((u: Json) => String(u.name ?? u.id));
    case 'relation':
      return (p.relation ?? []).map((r: Json) => String(r.id));
    case 'files':
      return (p.files ?? []).map((f: Json) => String(f.name ?? ''));
    case 'unique_id':
      return p.unique_id ? `${p.unique_id.prefix ? `${p.unique_id.prefix}-` : ''}${p.unique_id.number}` : null;
    case 'formula': {
      const f = p.formula ?? {};
      const v = f[f.type];
      return v === undefined ? null : typeof v === 'object' && v !== null ? JSON.stringify(v) : v;
    }
    case 'created_by':
    case 'last_edited_by':
      return p[p.type]?.name ?? p[p.type]?.id ?? null;
    default:
      return `[${String(p?.type ?? 'unknown')}]`;
  }
}

export function simplifyProperties(props: unknown): Record<string, Simple> {
  const out: Record<string, Simple> = {};
  for (const [k, v] of Object.entries((props ?? {}) as Record<string, Json>)) out[k] = simplifyProperty(v);
  return out;
}

export interface PropertySummary {
  type: string;
  options?: string[];
  data_source_id?: string;
}

const OPTIONS_MAX = 100;

/** data source의 속성 정의를 필터·정렬·생성에 필요한 만큼(이름, 타입, 선택지, 관계 대상)으로 줄인다. */
export function summarizeSchema(props: unknown): Record<string, PropertySummary> {
  return Object.fromEntries(
    Object.entries((props ?? {}) as Record<string, Json>).map(([name, p]) => {
      const type = String(p?.type ?? 'unknown');
      const out: PropertySummary = { type };
      const options = p?.[type]?.options;
      if (Array.isArray(options)) {
        out.options = options.slice(0, OPTIONS_MAX).map((o: Json) => String(o?.name ?? ''));
        if (options.length > OPTIONS_MAX) out.options.push(`…외 ${options.length - OPTIONS_MAX}개`);
      }
      if (type === 'relation' && typeof p.relation?.data_source_id === 'string') out.data_source_id = p.relation.data_source_id;
      return [name, out];
    }),
  );
}

/** 코드포인트 경계를 지키며 max 문자 단위로 자른다. */
export function splitText(s: string, max = RICH_TEXT_MAX): string[] {
  if (s.length <= max) return [s];
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    let end = Math.min(s.length, i + max);
    // 서로게이트 쌍 가운데서 자르지 않는다.
    const c = s.charCodeAt(end - 1);
    if (end < s.length && c >= 0xd800 && c <= 0xdbff) end -= 1;
    out.push(s.slice(i, end));
    i = end;
  }
  return out;
}

export function richText(s: string): Json[] {
  return splitText(s).map((content) => ({ type: 'text', text: { content } }));
}

/** 2,000자를 넘는 text 항목을 같은 서식으로 여러 항목으로 나눈다. */
function splitRichArray(arr: Json[]): Json[] {
  const out: Json[] = [];
  for (const item of arr) {
    const content = item?.type === 'text' || item?.text ? item?.text?.content : undefined;
    if (typeof content === 'string' && content.length > RICH_TEXT_MAX) {
      for (const part of splitText(content)) out.push({ ...item, text: { ...item.text, content: part } });
    } else {
      out.push(item);
    }
  }
  return out;
}

/** 블록 트리 안의 rich_text·caption 배열을 재귀적으로 정규화한다. */
export function normalizeBlocks(blocks: Json[]): Json[] {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const o: Json = {};
    for (const [k, val] of Object.entries(v as Json)) {
      if ((k === 'rich_text' || k === 'caption') && Array.isArray(val)) {
        const split = splitRichArray(val as Json[]);
        if (split.length > ARRAY_MAX) {
          throw new GateError('INVALID_INPUT', `한 블록의 ${k}가 분할 후 ${split.length}개로 100개 한도를 넘는다. 블록을 나눠 보낸다.`);
        }
        o[k] = split;
      } else {
        o[k] = walk(val);
      }
    }
    return o;
  };
  return blocks.map((b) => walk(b) as Json);
}

/** 평문 → 문단 블록. 빈 줄로 문단을 나누고, 긴 문단은 rich text 100개(=20만 자) 단위로 블록을 나눈다. */
export function textToBlocks(text: string): Json[] {
  const blocks: Json[] = [];
  for (const para of text.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    if (!para.trim()) continue;
    const parts = richText(para);
    for (let i = 0; i < parts.length; i += ARRAY_MAX) {
      blocks.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: parts.slice(i, i + ARRAY_MAX) } });
    }
  }
  return blocks;
}

export function chunk<T>(arr: T[], size = ARRAY_MAX): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export function summarizeBlock(b: Json): string {
  const t = String(b?.type ?? 'unknown');
  const body = b?.[t];
  const text = body?.rich_text ? plainText(body.rich_text) : body?.title ?? '';
  return `- [${t}] ${String(text).slice(0, 500)}${b?.has_children ? ' (하위 블록 있음)' : ''} (id: ${String(b?.id ?? '')})`;
}
