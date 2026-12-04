# 수동 검증 체크리스트 (실제 토큰을 넣은 뒤)

자동 테스트는 목 서버와 가짜 클라이언트로만 돌았다. 아래는 실제 Notion API로만 확인할 수 있는 항목이다.
준비: 테스트용 워크스페이스에 내부 통합 두 개(읽기 전용 / 읽기·삽입·수정)를 만들고, 테스트 페이지 몇 개만 연결한다.
각 항목 옆의 "근거"는 `docs/spike.md`에서 "확인 못 함"이거나 문서로만 확인한 부분이다.

| # | 할 일 | 기대 결과 | 근거 |
|---|---|---|---|
| 1 | 두 토큰으로 각각 `notion-gate setup ro --cap read`, `notion-gate setup rw --max write --cap read_write` | 출력된 workspace_id·workspace_name이 Notion 설정 화면과 같다. `whoami`에 그대로 나온다. owner가 `workspace` | spike ② (`bot.workspace_id` 경로 실응답 미확인) |
| 2 | 읽기 전용 토큰을 일부러 `--cap read_write`로 선언하고 승인된 프로젝트에서 `create_page` | Notion이 403 → `NOTION_403_restricted_resource`(코드 이름은 실제 응답으로 확인) | spike ⑥ (create의 필요 capability 표기가 문서에서 엇갈림) |
| 3 | `fetch_page`: 일반 페이지 / 북마크·임베드가 있는 페이지 / 아주 긴 페이지 | 마크다운 본문, `불러오지 못한 블록` 안내, `next_cursor`로 이어 읽기. 2026-03-11에서 `markdown_version=v2` 명시 요청이 받아들여지는지 | spike ③ |
| 4 | data source가 2개인 database ID로 `query_data_source` | `AMBIGUOUS_DATA_SOURCE`와 data source 목록 | spike ⑥ |
| 5 | `trash` 권한 프로젝트에서 `trash_page` → Notion 휴지통에서 복원. 같은 일을 읽기·삽입만 있는 토큰으로 | 휴지통으로 가고 복원된다. 삽입만 있는 토큰은 403(정확한 코드 기록) | spike ④ (update capability 필요는 문서로만 확인) |
| 6 | `append`로 150블록, 2,500자 문단 한 개 | 100+50으로 나뉘어 순서대로 붙는다. 문단은 rich text 2개(2,000+500) | spike ⑤ |
| 7 | `position: {type:"start"}`로 150블록 append | 101번째 블록이 100번째 바로 뒤에 온다(응답 `results`가 새 블록만 돌려준다는 문서 내용 확인) | spike ⑤ |
| 8 | 다른 워크스페이스 토큰을 기존 별칭 이름으로 환경변수(`NOTION_GATE_TOKEN_<ALIAS>`)에 넣고 도구 호출 | `WORKSPACE_MISMATCH` | — |
| 9 | 윈도우에서 `notion-gate install-mcp` 출력 명령 그대로 등록 → Claude Code에서 `/mcp`로 연결 확인. `cmd /c` 없는 변형도 시도 | 어느 쪽이 되는지 기록해 `install_mcp.ts`와 spike ⑨ 갱신 | spike ⑨ |
| 10 | Claude Code에서 프로젝트를 열고 `whoami` | 감지 근거가 `env:CLAUDE_PROJECT_DIR`, `mcp:roots`, `cwd` 중 무엇인지 기록 | spike 기타 |
| 11 | 쓰기 몇 번 후 `notion-gate whoami --verify-audit` / 로그 한 줄을 손으로 고친 뒤 다시 | 처음엔 "정상", 고친 뒤엔 그 줄 번호로 "깨짐" | — |
| 12 | 리눅스(데스크톱 세션 없는 서버)에서 `setup` | 키링 오류가 Secret Service 안내와 환경변수 대안으로 바뀌어 나온다 | spike ⑪ |
| 13 | 429 유도(짧은 시간에 search 수십 번) | GET/search는 Retry-After만큼 기다린 뒤 성공, 쓰기는 `RATE_LIMITED`로 즉시 끝남 | spike ⑦ |
| 14 | 새 별칭으로 `npx -y notion-gate@0.2.0 init`(프로젝트 파일이 있는 폴더 / 없는 폴더), 끝난 뒤 새 Claude Code 세션에서 `whoami` | 토큰이 화면에 보이지 않고, 상한 `read`로 저장되며, `y`일 때만 등록된다. 다시 실행하면 토큰을 묻지 않는다 | init 설계 |
| 15 | 윈도우에서 14번. 데스크톱 앱만 설치한 환경(`claude` 명령 없음)에서 14번 | `cmd /c npx` 등록으로 연결되는지, 명령 출력만으로 안내가 충분한지 기록 | 둘 다 미확인 |

## 확인 기록

### 2026-12-03 · macOS · 읽기 전용 토큰

서버를 MCP 클라이언트 스크립트로 직접 띄워 확인했다(Claude Code 세션을 거치지 않음).

| 항목 | 결과 |
|---|---|
| `setup` | `/users/me`에서 workspace_id·이름을 받았다(1번의 읽기 전용 부분) |
| `search`, `fetch_page`(일반 페이지), `query_data_source` | 성공. `/markdown?markdown_version=v2`가 받아들여졌다(3번의 일부) |
| `query_data_source` 속성 구조 | 행이 없는 data source에서도 속성 이름·타입을 받았다. 없는 속성 필터는 `NOTION_400_validation_error`와 실제 속성 목록 |
| `CLAUDE_PROJECT_DIR` 감지 | 환경변수를 직접 넣어 확인. **Claude Code 세션 안에서의 `whoami`(10번)는 아직** |

### 2026-12-03 · macOS · `init` (0.2.0, 게시 전)

| 항목 | 결과 |
|---|---|
| 가짜 토큰으로 `init`(의사 터미널, 임시 설정 디렉터리) | 입력이 화면에 나오지 않았고 `NOTION_401_unauthorized`로 종료 1, 설정 파일 없음 |
| 이미 설정·등록된 프로젝트에서 `init`(실제 API, 읽기만) | 토큰을 묻지 않았고 접근 확인 성공, 등록은 건드리지 않음, 사용자 설정 변화 없음(14번의 재실행 부분) |
| tarball을 `npm exec`로 실행 | 실행 경로가 npm 캐시의 `_npx` 아래 → `npx -y notion-gate@0.2.0` 등록 대상 |

### 2026-12-04 · macOS · 0.2.0 게시 후

| 항목 | 결과 |
|---|---|
| 빈 npm 캐시로 `npx -y notion-gate@0.2.0` | `--version` 0.2.0, 비TTY `init` 종료 2, 레지스트리 shasum이 게시 전 패키지와 같음 |
| 설정이 끝난 프로젝트에서 게시본 `init` 재실행(실제 API, 읽기만) | 토큰을 묻지 않고 접근 확인 성공, 사용자 설정 변화 없음(14번의 재실행 부분) |
| Claude Code 세션 안에서 `whoami`(10번) | 감지 근거 `env:CLAUDE_PROJECT_DIR`. 프로젝트 파일이 없는 폴더에서 전부 `read`, 기본 별칭 없음 |
| 게시본 `whoami --verify-audit` | 승인된 프로젝트를 `cwd`로 감지, 감사 로그 체인 "정상"(11번의 앞부분) |

미확인: 2, 4~9, 12, 13, 15번과 1·3·11·14번의 나머지.

