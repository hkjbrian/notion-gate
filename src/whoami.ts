// whoami 출력(도구·CLI 공용). 네트워크를 쓰지 않고 설정·정책에서 계산한 값만 보여 준다.
import type { Resolution } from './policy/resolve.js';

export interface WhoamiRow {
  alias: string;
  workspace_id: string;
  workspace_name: string;
  owner: string;
  ceiling: string;
  requested: string;
  effective: string;
  declared_capability: string;
  write_parents?: string[];
  notes: string[];
  default: boolean;
}

export interface WhoamiJson {
  detection: { kind: string; dir: string; project_file: string | null; approval: string | null };
  default: string | null;
  workspaces: WhoamiRow[];
  inactive: { alias: string; code: string; reason: string }[];
  error: string | null;
}

export function whoamiJson(r: Resolution): WhoamiJson {
  return {
    detection: { kind: r.start.kind, dir: r.start.dir, project_file: r.projectFile ?? null, approval: r.approval ?? null },
    default: r.defaultAlias ?? null,
    workspaces: [...r.active.values()].map((e) => ({
      alias: e.alias,
      workspace_id: e.workspace_id,
      workspace_name: e.workspace_name ?? '—',
      // 내부 통합 토큰만 받는다(setup에서 owner.type === "workspace" 확인). 개인 계정은 API로 알 수 없다.
      owner: 'workspace',
      ceiling: e.ceiling,
      requested: e.requested,
      effective: e.effective,
      declared_capability: e.declared,
      write_parents: e.write_parents,
      notes: e.notes,
      default: e.alias === r.defaultAlias,
    })),
    inactive: r.inactive.map((i) => ({ ...i })),
    error: r.error ? `${r.error.code}: ${r.error.message}` : null,
  };
}

const KIND_LABEL: Record<string, string> = { env: 'env:CLAUDE_PROJECT_DIR', roots: 'mcp:roots', cwd: 'cwd' };

export function whoamiText(r: Resolution): string {
  const j = whoamiJson(r);
  const lines: string[] = [];
  const src = `${KIND_LABEL[j.detection.kind] ?? j.detection.kind} ${j.detection.dir} → ${j.detection.project_file ?? '(프로젝트 파일 없음: 전부 read, 기본 없음)'}`;
  lines.push(`감지: ${src}`);
  if (j.detection.approval) {
    const label = { approved: '승인됨', never_approved: '미승인', changed: '승인 후 변경됨(재승인 필요)' }[j.detection.approval] ?? j.detection.approval;
    lines.push(`승인: ${label}`);
  }
  if (j.error) lines.push(`오류: ${j.error}`);
  lines.push(`기본 별칭: ${j.default ?? '없음'}`);
  lines.push('');
  const header = ['별칭', 'workspace_id', 'workspace_name', 'owner', '상한', '요청', '실효', '토큰능력(선언)'];
  const rows = j.workspaces.map((w) => [
    `${w.alias}${w.default ? ' (기본)' : ''}`,
    w.workspace_id,
    w.workspace_name,
    w.owner,
    w.ceiling,
    w.requested,
    w.effective !== w.requested ? `${w.effective}*` : w.effective,
    w.declared_capability,
  ]);
  if (rows.length === 0) {
    lines.push('등록된 워크스페이스가 없다. 터미널에서 notion-gate setup <별칭>을 실행한다.');
  } else {
    const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
    const fmt = (r: string[]) => r.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd();
    lines.push(fmt(header));
    for (const r of rows) lines.push(fmt(r));
    for (const w of j.workspaces) {
      if (w.notes.length && w.effective !== w.requested) lines.push(`  * ${w.alias}: ${w.notes.join('; ')}`);
      if (w.write_parents) lines.push(`  ${w.alias} write_parents: ${w.write_parents.join(', ')}`);
    }
  }
  for (const i of j.inactive) lines.push(`비활성 ${i.alias}: ${i.code} — ${i.reason}`);
  lines.push('');
  lines.push('토큰 능력은 setup 때 사용자가 선언한 값이다(API로 검증 불가). owner는 항상 workspace라 토큰 주인 개인은 표시할 수 없다.');
  return lines.join('\n');
}
