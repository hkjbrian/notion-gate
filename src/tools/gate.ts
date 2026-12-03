// 도구 공통: 별칭 선택 → 권한 검사 → 토큰·워크스페이스 확인 → 실행 → 감사 기록.
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import type { AuditLog } from '../audit/log.js';
import { errorResult, GateError, type ToolResult } from '../errors.js';
import type { Me, NotionClient } from '../notion/client.js';
import type { Effective, Resolution } from '../policy/resolve.js';
import { compactId, permAtLeast, type Perm } from '../policy/schema.js';
import type { Logger } from '../util/log.js';

export interface Runtime {
  /** 매 호출마다 다시 계산한다(approve가 재시작 없이 반영되게). */
  resolvePolicy(): Promise<Resolution>;
  /** 토큰이 없으면 TOKEN_MISSING을 던진다. */
  clientFor(alias: string): NotionClient;
  audit: AuditLog;
  logger: Logger;
}

export interface GateCtx {
  alias: string;
  eff: Effective;
  client: NotionClient;
  policy: Resolution;
  /** 감사 로그에 남길 대상·이전 값. 핸들러가 채운다. */
  audit: { target_id?: string; before?: { title?: string; properties?: unknown; parent?: unknown } };
}

export interface ToolDef<S extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  inputSchema: S;
  annotations: ToolAnnotations;
  /** null이면 Notion에 접근하지 않는 도구(whoami) */
  need: Perm | null;
  handler(args: z.infer<z.ZodObject<S>>, ctx: GateCtx | null, rt: Runtime): Promise<ToolResult>;
}

const meCache = new WeakMap<NotionClient, Promise<Me>>();

/** 첫 호출 때 /users/me를 한 번 불러 workspace_id를 대조한다. */
async function verifyWorkspace(client: NotionClient, eff: Effective, logger: Logger): Promise<void> {
  let p = meCache.get(client);
  if (!p) {
    p = client.me();
    meCache.set(client, p);
    p.catch(() => meCache.delete(client));
  }
  const me = await p;
  if (!me.workspaceId) {
    logger.warn(`/users/me 응답에 workspace_id가 없어 "${eff.alias}"의 워크스페이스를 대조하지 못했다.`);
    return;
  }
  if (compactId(me.workspaceId) !== compactId(eff.workspace_id)) {
    throw new GateError(
      'WORKSPACE_MISMATCH',
      `"${eff.alias}" 토큰의 워크스페이스(${me.workspaceId})가 설정(${eff.workspace_id})과 다르다. notion-gate setup ${eff.alias}로 토큰을 다시 넣는다.`,
    );
  }
}

export function pickAlias(policy: Resolution, requested: string | undefined): { alias: string; eff: Effective } {
  if (policy.error) throw new GateError(policy.error.code, `${policy.projectFile ?? ''}: ${policy.error.message}`);
  const names = [...policy.active.keys()];
  const alias = requested ?? policy.defaultAlias;
  if (!alias) {
    throw new GateError(
      'NO_DEFAULT_WORKSPACE',
      `기본 워크스페이스가 없다(프로젝트 파일 없음). workspace 인자를 준다. 사용 가능: ${names.join(', ') || '(없음 — notion-gate setup)'}`,
    );
  }
  const eff = policy.active.get(alias);
  if (!eff) {
    const ina = policy.inactive.find((i) => i.alias === alias);
    if (ina) throw new GateError(ina.code === 'WORKSPACE_MISMATCH' ? 'WORKSPACE_MISMATCH' : 'WORKSPACE_INACTIVE', `"${alias}": ${ina.reason}`);
    throw new GateError('UNKNOWN_WORKSPACE', `"${alias}"는 이 프로젝트에서 쓸 수 없다. 사용 가능: ${names.join(', ') || '(없음)'}`);
  }
  return { alias, eff };
}

export function checkPermission(tool: string, eff: Effective, need: Perm): void {
  if (permAtLeast(eff.effective, need)) return;
  const downgraded = eff.notes.some((n) => n.includes('강등'));
  if (downgraded && permAtLeast(eff.requested, need)) {
    throw new GateError(
      'UNAPPROVED_PROJECT',
      `${tool}에는 ${need}가 필요하지만 프로젝트 파일이 승인되지 않아 "${eff.alias}"가 read로 강등됐다. 사용자가 터미널에서 notion-gate approve를 실행해야 한다.`,
    );
  }
  throw new GateError(
    'PERMISSION_DENIED',
    `${tool}에는 ${need}가 필요하다. "${eff.alias}"의 실효 권한은 ${eff.effective}(상한 ${eff.ceiling}, 프로젝트 요청 ${eff.requested}, 토큰 능력 ${eff.declared})${eff.notes.length ? ` — ${eff.notes.join('; ')}` : ''}`,
  );
}

/** 핸들러 실행 + 감사 기록. 프로토콜 예외는 던지지 않고 isError 결과로 돌려준다. */
export async function runTool<S extends z.ZodRawShape>(
  def: ToolDef<S>,
  args: z.infer<z.ZodObject<S>>,
  rt: Runtime,
): Promise<ToolResult> {
  if (def.need === null) {
    try {
      return await def.handler(args, null, rt);
    } catch (e) {
      return errorResult(e);
    }
  }
  let policy: Resolution | undefined;
  let alias: string | undefined;
  let eff: Effective | undefined;
  const ctxAudit: GateCtx['audit'] = {};
  try {
    policy = await rt.resolvePolicy();
    ({ alias, eff } = pickAlias(policy, (args as { workspace?: string }).workspace));
    checkPermission(def.name, eff, def.need);
    const client = rt.clientFor(alias);
    await verifyWorkspace(client, eff, rt.logger);
    const res = await def.handler(args, { alias, eff, client, policy, audit: ctxAudit }, rt);
    record(rt, def.name, policy, alias, eff, ctxAudit, res.isError ? 'error' : 'ok');
    return res;
  } catch (e) {
    const denied =
      e instanceof GateError &&
      ['PERMISSION_DENIED', 'UNAPPROVED_PROJECT', 'PARENT_NOT_ALLOWED', 'UNKNOWN_WORKSPACE', 'NO_DEFAULT_WORKSPACE', 'WORKSPACE_MISMATCH', 'WORKSPACE_INACTIVE', 'TITLE_MISMATCH'].includes(e.code);
    record(rt, def.name, policy, alias, eff, ctxAudit, denied ? 'denied' : 'error', e instanceof GateError ? e.code : 'INTERNAL_ERROR');
    return errorResult(e);
  }
}

function record(
  rt: Runtime,
  tool: string,
  policy: Resolution | undefined,
  alias: string | undefined,
  eff: Effective | undefined,
  a: GateCtx['audit'],
  outcome: 'ok' | 'denied' | 'error',
  error_code?: string,
): void {
  try {
    rt.audit.append({
      tool,
      alias,
      workspace_id: eff?.workspace_id,
      project: policy?.projectFile,
      target_id: a.target_id,
      before: a.before,
      outcome,
      error_code,
    });
  } catch (e) {
    rt.logger.error(`감사 로그 기록 실패: ${(e as Error).message}`);
  }
}

/** write_parents가 설정된 별칭에서 부모(또는 대상 자신)가 목록 안인지 검사한다. 조상 재귀 검사는 하지 않는다(v1 한계). */
export function checkParent(eff: Effective, candidates: (string | undefined)[], what: string): void {
  if (!eff.write_parents) return;
  const allowed = new Set(eff.write_parents.map(compactId));
  if (candidates.some((c) => c && allowed.has(compactId(c)))) return;
  throw new GateError(
    'PARENT_NOT_ALLOWED',
    `${what}의 부모(${candidates.filter(Boolean).join(', ') || '알 수 없음'})가 "${eff.alias}"의 write_parents에 없다. 바로 위 부모만 검사한다(조상 재귀 검사 없음).`,
  );
}
