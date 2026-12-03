import { z } from 'zod';

export const PERMS = ['read', 'write', 'trash'] as const;
export type Perm = (typeof PERMS)[number];
export type DeclaredCap = 'read' | 'read_write';

export const permRank = (p: Perm): number => PERMS.indexOf(p);
export const minPerm = (...ps: Perm[]): Perm => ps.reduce((a, b) => (permRank(a) <= permRank(b) ? a : b));
export const permAtLeast = (have: Perm, need: Perm): boolean => permRank(have) >= permRank(need);

export const AliasSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, '별칭은 소문자·숫자·`-`·`_`로 1~32자');

/** Notion ID: 하이픈 유무와 관계없이 32자리 16진수. 비교 전에 normalizeId로 맞춘다. */
export const NotionIdSchema = z
  .string()
  .refine((s) => /^[0-9a-f]{32}$/i.test(s.replace(/-/g, '')), 'Notion ID(32자리 16진수)여야 한다');

const PermSchema = z.enum(PERMS);

export const UserConfigSchema = z.object({
  version: z.literal(1),
  workspaces: z
    .record(
      AliasSchema,
      z.object({
        workspace_id: NotionIdSchema,
        workspace_name: z.string().optional(),
        max_permission: PermSchema,
        declared_capability: z.enum(['read', 'read_write']),
      }),
    )
    .default({}),
  approvals: z.record(z.string(), z.object({ sha256: z.string(), approved_at: z.string() })).default({}),
  allow_file_secrets: z.boolean().optional(),
});
export type UserConfig = z.infer<typeof UserConfigSchema>;

export const ProjectPolicySchema = z
  .object({
    version: z.literal(1),
    default: AliasSchema,
    workspaces: z.record(
      AliasSchema,
      z.object({
        workspace_id: NotionIdSchema,
        permission: PermSchema,
        write_parents: z.array(NotionIdSchema).optional(),
      }),
    ),
  })
  .superRefine((v, ctx) => {
    if (!(v.default in v.workspaces)) {
      ctx.addIssue({ code: 'custom', message: `default "${v.default}"가 workspaces에 없다`, path: ['default'] });
    }
  });
export type ProjectPolicy = z.infer<typeof ProjectPolicySchema>;

export const emptyUserConfig = (): UserConfig => ({ version: 1, workspaces: {}, approvals: {} });

/** 하이픈 없는 소문자 32자리로 맞춘다(비교용). */
export function compactId(id: string): string {
  return id.replace(/-/g, '').toLowerCase();
}
