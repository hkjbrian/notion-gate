import { z } from 'zod';

export const workspaceArg = z
  .string()
  .optional()
  .describe('워크스페이스 별칭. 생략하면 프로젝트 기본 별칭(.notion-gate.json의 default).');

export const json = (v: unknown): string => JSON.stringify(v, null, 2);
