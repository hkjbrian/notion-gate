import { z } from 'zod';
import { GateError } from '../errors.js';
import type { Json, NotionClient, Position } from '../notion/client.js';
import { chunk } from '../notion/render.js';

export const positionArg = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('end') }),
    z.object({ type: z.literal('start') }),
    z.object({ type: z.literal('after_block'), after_block_id: z.string().min(1) }),
  ])
  .optional()
  .describe('삽입 위치. 기본 end');

export type PositionArg = z.infer<typeof positionArg>;

export function toPosition(p: PositionArg): Position | undefined {
  if (!p) return undefined;
  if (p.type === 'after_block') return { type: 'after_block', after_block: { id: p.after_block_id } };
  return { type: p.type };
}

/**
 * 100블록 단위로 순차 PATCH. 두 번째 덩이부터는 앞 덩이의 마지막 새 블록 뒤에 붙인다(end면 계속 end).
 * 중간 실패 시 몇 덩이까지 성공했는지 담아 같은 코드로 다시 던진다. 자동 재시도는 하지 않는다.
 */
export async function appendInChunks(
  client: NotionClient,
  parentId: string,
  blocks: Json[],
  position: Position | undefined,
): Promise<{ chunks: number; blocks: number }> {
  const parts = chunk(blocks);
  let pos = position;
  let done = 0;
  let doneBlocks = 0;
  for (const part of parts) {
    try {
      const r = await client.appendChildren(parentId, part, pos);
      done++;
      doneBlocks += part.length;
      if (pos && pos.type !== 'end') {
        const results = (r.results ?? []) as { id?: string }[];
        const lastId = results[results.length - 1]?.id;
        if (!lastId && done < parts.length) {
          throw new GateError('PARTIAL_WRITE', '응답에서 마지막 블록 ID를 찾지 못해 이어 붙일 위치를 정할 수 없다.');
        }
        if (lastId) pos = { type: 'after_block', after_block: { id: lastId } };
      }
    } catch (e) {
      const code = e instanceof GateError ? e.code : 'PARTIAL_WRITE';
      const msg = e instanceof Error ? e.message : String(e);
      throw new GateError(
        code,
        `${parts.length}덩이 중 ${done}덩이(블록 ${doneBlocks}/${blocks.length}개) 성공 후 실패했다. 남은 블록은 보내지 않았다. 원인: ${msg}`,
        { chunks_done: done, chunks_total: parts.length, blocks_done: doneBlocks },
      );
    }
  }
  return { chunks: done, blocks: doneBlocks };
}

/** 사용자가 넘긴 블록 배열의 최소 검증. 상세 스키마는 Notion이 검사한다. */
export const blocksArg = z
  .array(z.record(z.string(), z.unknown()).refine((b) => typeof b.type === 'string', '각 블록에 type이 필요하다'))
  .max(1000)
  .optional();
