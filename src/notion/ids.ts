// Notion ID·URL 파싱. 결과는 하이픈 있는 UUID 형식(8-4-4-4-12, 소문자).
import { GateError } from '../errors.js';

const HEX32 = /[0-9a-f]{32}/i;

export function dashed(hex32: string): string {
  const h = hex32.toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * 받아들이는 형태: 32자리 16진수, 하이픈 UUID, notion.so / notion.site / www.notion.so URL
 * (`…/Title-<32hex>`, `…/<32hex>?v=…`). URL에서는 경로 마지막 조각의 32자리를 쓴다.
 */
export function parseNotionId(input: string): string {
  const s = input.trim();
  const compact = s.replace(/-/g, '');
  if (/^[0-9a-f]{32}$/i.test(compact)) return dashed(compact);
  let url: URL | undefined;
  try {
    url = new URL(s);
  } catch {
    url = undefined;
  }
  if (url && /^https?:$/.test(url.protocol) && /(^|\.)notion\.(so|site)$/i.test(url.hostname)) {
    const last = url.pathname.split('/').filter(Boolean).pop() ?? '';
    const m = HEX32.exec(last.replace(/-/g, '').slice(-32));
    if (m && m.index === 0) return dashed(m[0]);
  }
  throw new GateError('INVALID_INPUT', `Notion ID나 URL로 해석할 수 없다: ${s.slice(0, 200)}`);
}
