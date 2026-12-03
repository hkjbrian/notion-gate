// 도구 오류 규약: isError: true, 본문 "CODE: 메시지". 메시지는 항상 마스킹한다.
import { redact } from './util/redact.js';

export type GateCode =
  | 'PERMISSION_DENIED'
  | 'UNKNOWN_WORKSPACE'
  | 'NO_DEFAULT_WORKSPACE'
  | 'UNAPPROVED_PROJECT'
  | 'WORKSPACE_MISMATCH'
  | 'PARENT_NOT_ALLOWED'
  | 'TOKEN_MISSING'
  | 'RATE_LIMITED'
  | 'WRITE_UNCERTAIN'
  | 'POLICY_INVALID'
  | 'WORKSPACE_INACTIVE'
  | 'INVALID_INPUT'
  | 'AMBIGUOUS_DATA_SOURCE'
  | 'TITLE_MISMATCH'
  | 'PARTIAL_WRITE'
  | 'NETWORK_ERROR'
  | `NOTION_${number}_${string}`;

export class GateError extends Error {
  constructor(
    readonly code: GateCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(redact(message));
    this.name = 'GateError';
  }
}

export interface ToolResult {
  [k: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

export function errorResult(e: unknown): ToolResult {
  if (e instanceof GateError) {
    return { isError: true, content: [{ type: 'text', text: redact(`${e.code}: ${e.message}`) }] };
  }
  const msg = e instanceof Error ? e.message : String(e);
  return { isError: true, content: [{ type: 'text', text: redact(`INTERNAL_ERROR: ${msg}`) }] };
}

export function textResult(text: string): ToolResult {
  return { content: [{ type: 'text', text: redact(text) }] };
}
