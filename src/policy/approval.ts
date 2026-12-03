// 프로젝트 파일 승인: 파일 바이트의 SHA-256을 사용자 설정에 저장한다.
// 파일이 바뀌면(해시 불일치) 다시 승인할 때까지 그 프로젝트의 요청 권한은 read로 강등된다.
import { createHash } from 'node:crypto';
import type { UserConfig } from './schema.js';

export function sha256(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

export type ApprovalState = 'approved' | 'never_approved' | 'changed';

export function approvalState(cfg: UserConfig, key: string, hash: string): ApprovalState {
  const a = cfg.approvals[key];
  if (!a) return 'never_approved';
  return a.sha256 === hash ? 'approved' : 'changed';
}

export function withApproval(cfg: UserConfig, key: string, hash: string, now: Date): UserConfig {
  return { ...cfg, approvals: { ...cfg.approvals, [key]: { sha256: hash, approved_at: now.toISOString() } } };
}
