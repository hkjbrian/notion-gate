# M0 스파이크 — 공식 문서로 확인한 것 / 확인 못 한 것

조사일: 2026-12-01. 실제 Notion 토큰 없이 **공개 문서와 npm 메타데이터만** 읽었다.
"확인됨"은 문서에 그렇게 적혀 있다는 뜻이지, 실제 호출로 검증했다는 뜻이 아니다.
실제 호출이 필요한 항목은 [수동 검증 체크리스트](manual-checklist.md)로 넘겼다.

| # | 항목 | 결과 | 출처 |
|---|---|---|---|
| ① | 2026-03-11 vs 2026-12-01 차이 | 확인됨 | https://developers.notion.com/reference/changes-by-version |
| ② | `/users/me`의 workspace_id·name 경로 | 확인됨(스키마), 실제 응답 예시는 문서에 없음 | https://developers.notion.com/reference/get-self |
| ③ | `/markdown` 인자·잘림 | 확인됨 | https://developers.notion.com/reference/retrieve-page-markdown |
| ④ | trash에 필요한 capability | 확인됨(문서) / 실호출 미검증 | https://developers.notion.com/reference/patch-page |
| ⑤ | append `position` 형식 | 확인됨 | https://developers.notion.com/reference/patch-block-children |
| ⑥ | database → data_sources 필드 | 확인됨 | https://developers.notion.com/reference/database-retrieve |
| ⑦ | 429/529 Retry-After | 확인됨 | https://developers.notion.com/reference/request-limits |
| ⑧ | MCP SDK 1.32 API | 확인됨(설치한 패키지의 `.d.ts`) | `node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.d.ts` |
| ⑨ | 윈도우 npx `cmd /c` | **확인 못 함** | https://code.claude.com/docs/en/mcp (해당 내용 없음) |
| ⑩ | `multi-workspace-for-notion` 비교 | 확인됨(패키지 README) | npm `multi-workspace-for-notion@0.4.1` |
| ⑪ | keyring 프리빌드 대상 | 확인됨(npm 메타데이터) | `npm view @napi-rs/keyring@2.1.2 optionalDependencies` |

## ① 버전 차이

- 2025-09-03: database와 data source 분리. 속성 관리·쿼리는 data source ID 기준.
- 2026-03-11: `archived` → `in_trash`(요청·응답 전부), append의 `after` → `position` 객체, 블록 타입 `transcription` → `meeting_notes`.
- 2026-12-01: search·data source query가 `filter_properties` 없으면 **title 속성만** 반환. status 필터 `equals`가 옵션 이름만 매칭. markdown v2가 기본, `markdown_version: "v1"`은 `validation_error`. markdown 업데이트의 `replace_content_range` 거부. person `name`이 null일 수 있음. 단일 항목 files/people 속성에 여러 값을 쓰면 `validation_error`.

**판정:** v1은 `Notion-Version: 2026-03-11` 상수 하나로 고정한다(`src/notion/client.ts`의 `NOTION_VERSION`).
2026-12-01로 올리면 query_data_source 결과에서 title 외 속성이 사라지므로 `filter_properties`를 함께 다뤄야 한다. v1.1 이후 과제.

## ② `/users/me`

스키마상 경로: `bot.workspace_id`(string), `bot.workspace_name`(string|null), `bot.owner.type`(`"workspace"`면 내부 통합).
문서는 "internal integration이면 owner가 workspace"라고 적는다. 그래서 토큰 주인 **개인 계정은 API로 알 수 없다** — whoami에서 표시하지 않는다.
실제 응답 예시는 문서에 없음 → 수동 체크리스트 1번. 코드(`src/notion/client.ts` `me()`)는 이 경로를 쓰되 필드가 없으면 `undefined`로 둔다.

## ③ `GET /v1/pages/{page_id}/markdown`

- 쿼리: `markdown_version`(`v1`|`v2`, 2026-03-11 이하 기본 v1·deprecated, v2 권장), `include_transcript`(기본 false).
- 응답: `object: "page_markdown"`, `id`, `markdown`, `truncated`, `unknown_block_ids`(최대 100), `warnings?`.
- 약 20,000 블록 초과 시 `truncated: true`, 잘린 하위 트리 ID가 `unknown_block_ids`에. 그 ID를 같은 엔드포인트에 다시 넣으면 하위 트리를 받는다.
- 미지원 블록(북마크·임베드·링크 미리보기 등)·공유 안 된 하위 페이지는 `<unknown url=… alt=…/>`로 나온다. 권한 없는 ID 재요청은 404.
- read content 권한 없으면 403, 없는 페이지는 404.

**구현:** `markdown_version=v2`를 명시해 요청한다. 2026-03-11에서 v2를 명시 요청할 수 있다는 것은 문서상 enum으로만 확인 — **실호출로는 확인 못 함**(체크리스트 3번).
`unknown_block_ids`가 있으면 ID 목록을 결과 끝에 안내하고, markdown 호출 자체가 404/403 외 이유로 실패하면 블록 API(`/blocks/{id}/children`) 요약으로 폴백한다.

## ④ trash capability

문서: Update page는 "update content capabilities"가 필요하고, `in_trash: true`로 휴지통 이동, `false`로 복원.
→ 읽기 전용 토큰(read content만)은 403이 나올 것으로 **문서상 추정**. 실호출 미검증(체크리스트 5번).

## ⑤ append `position`

`PATCH /v1/blocks/{block_id}/children`(POST가 아니라 **PATCH**). 한 요청 최대 100 children, 중첩 2단계.
`position`: `{ "type": "end" }`(기본) / `{ "type": "start" }` / `{ "type": "after_block", "after_block": { "id": "…" } }`. `after`와 동시 사용 불가.
응답은 **새로 만든 1단계 블록만**("Returns a paginated list of newly created first level children").
→ 100개 초과 분할 시 두 번째 덩이부터 앞 덩이 마지막 블록 뒤(`after_block`)에 붙인다. `end`면 계속 `end`.
필요 capability: insert content.

구현 메모: 계획서는 "쓰기 POST 무재시도"라고 했지만 Notion 쓰기는 POST(create)와 PATCH(append·update·trash)가 섞여 있다. **GET 외 모든 메서드를 자동 재시도하지 않는다.**

## ⑥ database → data sources

Retrieve database 응답의 `data_sources: [{ id, name }]`. Create page는 `parent`로 `page_id`/`database_id`/`data_source_id`를 받고, `markdown`(string, `children`과 배타) 파라미터와 `children` 최대 100을 받는다.
문서상 create page 필요 capability는 "Insert Content"인데 같은 문서 뒤쪽은 "update content"라고도 적어 **표기가 엇갈림**(체크리스트 2번에서 확인).

## ⑦ 속도 제한

- 일반 플랜 연결당 평균 3 rps(분당 180), Business/Enterprise 10 rps. data source query는 별도 약 3 rps. 워크스페이스 공유 한도도 있음.
- 429 `rate_limited`, `Retry-After`는 **정수 초**. 연결 한도면 최대 60초, 워크스페이스 한도는 1분 초과 가능. 본문 `additional_data.retry_after`에도 같은 값(문자열).
- 529 `service_overload` → 429와 같은 방식으로 재시도.
- 크기: rich text `text.content` 2,000자, 블록/rich text 배열 100개, 페이로드 1,000블록·500KB. 초과 시 400 `validation_error`.

**구현:** 별칭당 약 3 rps 큐(334ms 간격). GET만 재시도(429/529/5xx/네트워크, 최대 3회, Retry-After 우선, 대기 상한 60초 넘으면 재시도하지 않고 `RATE_LIMITED`).

## ⑧ MCP SDK 1.32.2

- `McpServer#registerTool(name, { title, description, inputSchema, outputSchema, annotations, _meta }, cb)` — 설치본 `.d.ts`로 확인. `tool()`은 deprecated.
- annotation: `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`.
- roots: `Server#getClientCapabilities()?.roots`, `Server#listRoots()`; 초기화 완료 콜백 `Server#oninitialized`.
- zod: SDK가 `zod/v3`와 `zod/v4/core` 둘 다 받음(zod 4.6.7 사용).

## ⑨ 윈도우 npx `cmd /c` — 확인 못 함

Claude Code MCP 문서에서 `cmd /c` 래퍼 언급을 찾지 못했다(페이지 일부만 읽힘).
일반적으로 윈도우에서 `npx`는 `npx.cmd`라 `spawn`이 셸 없이 못 찾는 경우가 있다는 것은 Node 동작이지만, Claude Code가 이를 처리하는지는 **확인 못 함**.
→ `install-mcp --os windows`는 `cmd /c` 변형과 전역 설치 변형(`notion-gate` 직접 실행)을 둘 다 출력하고, 전역 설치를 권장. 체크리스트 8번.

## ⑩ `multi-workspace-for-notion` 0.4.1

README 기준: 공식 **호스팅 Notion MCP(mcp.notion.com)** 앞에 서는 로컬 프록시. 워크스페이스마다 OAuth(DCR + PKCE, localhost 콜백)로 연결하고 공식 도구를 그대로 중계한다.
notion-gate와 다른 점: notion-gate는 **내부 통합 토큰 + REST API 직접 호출**, 도구 8개만, 프로젝트별 권한 상한·승인·감사 로그가 핵심. OAuth를 쓰지 않으므로 팀이 계정 하나를 공유하는 상황에서 역할별(읽기 전용/읽기·쓰기) 토큰을 나눌 수 있다.

## ⑪ `@napi-rs/keyring` 2.1.2 프리빌드

darwin x64·arm64, win32 x64·ia32·arm64(msvc), linux x64·arm64(gnu/musl), linux arm gnueabihf, linux riscv64 gnu, freebsd x64.
리눅스는 Secret Service(D-Bus) 기본이며 `EntryOptions`로 `keyutils` 저장소를 고를 수 있다(타입 정의로 확인). v1은 기본 저장소만 쓰고, 실패하면 환경변수·파일 폴백을 안내한다.

## 기타 확인 못 함

- (2026-12-03 해소) Claude Code는 stdio MCP 서버에 `CLAUDE_PROJECT_DIR`을 넘긴다 — https://code.claude.com/docs/en/mcp. 감지 순서 `CLAUDE_PROJECT_DIR` → roots → cwd는 그대로 둔다.
- Claude Code가 MCP `roots` capability를 광고하는지 — 확인 못 함. 광고하지 않으면 roots 단계를 건너뛴다.
- 개발 도구 엔진 요구: vitest 5.1.2 `^22.12 || ^24 || >=26`, undici 8.14 `>=22.19`. 런타임 의존성(SDK `>=18`, keyring, zod)은 Node 20에서 동작해야 하지만 **테스트는 Node 22+에서만 돈다**. CI는 테스트를 22·24에서, Node 20은 빌드 산출물 스모크만.
