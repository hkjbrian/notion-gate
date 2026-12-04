# notion-gate

Claude Code(또는 다른 MCP 클라이언트)가 **프로젝트 폴더마다 정해진 Notion 워크스페이스에, 정해진 권한까지만** 접근하게 하는 로컬 stdio MCP 서버.

> 상태: v0.2.0, [npm](https://www.npmjs.com/package/notion-gate)에 게시(2026-12-04). CI는 Linux·macOS·Windows에서 통과한다. 실제 Notion API로는 macOS에서 읽기 도구(`search`·`fetch_page`·`query_data_source`)와 설정이 끝난 프로젝트의 `init` 재실행, Claude Code 세션 안의 `whoami`를 확인했다. **실제 토큰으로 처음부터 하는 `init`, 쓰기 도구, 윈도우·리눅스 실환경은 확인하지 않았다**(목 서버·CI 테스트만). 남은 항목은 [수동 검증 체크리스트](docs/manual-checklist.md).
> Notion Labs와 관계없는 비공식 프로젝트다.

## 한눈에 보기

| 기능 | 내용 |
|---|---|
| 폴더별 워크스페이스 | 프로젝트의 `.notion-gate.json`에 따라 Claude Code가 쓸 워크스페이스가 정해진다. 파일에는 비밀이 없어 커밋해서 팀이 공유한다 |
| 권한 상한 | `read` → `write` → `trash`. 사용자 상한·프로젝트 요청·토큰 능력 중 가장 낮은 값이 적용된다 |
| 사람 승인 | 프로젝트 파일이 `read`보다 큰 권한을 요청하면 사람이 터미널에서 `approve`해야 한다. 파일이 바뀌면 다시 승인해야 한다 |
| 토큰 보관 | OS 키링. 설정·프로젝트 파일에는 들어가지 않는다 |
| 도구 8개 | 확인 1개, 읽기 3개, 쓰기 3개, 휴지통 이동 1개. 영구 삭제는 없다 |
| 감사 로그 | `whoami`를 뺀 도구 호출을 로컬에 기록하고, 변조를 탐지할 수 있다 |

## 빠른 시작

준비: Node.js 20 이상, 그리고 읽게 할 워크스페이스의 **읽기 전용 connection 토큰**([만드는 법과 페이지 연결](#4-통합-만들기와-페이지-연결)).

프로젝트 폴더의 터미널에서 실행한다.

```sh
npx -y notion-gate@0.2.0 init
```

| 상황 | `init`이 하는 일 |
|---|---|
| 프로젝트에 `.notion-gate.json`이 **있다**(팀에 합류) | 파일의 기본 별칭을 설정한다(다른 별칭은 `y/N`으로 묻는다). 토큰의 워크스페이스가 파일과 다르면 저장하지 않는다 |
| **없다**(처음 도입) | 별칭을 묻고, 읽기 전용 프로젝트 파일을 만들지 묻는다. 만든 파일은 커밋해 팀과 공유한다 |

두 경우 모두 토큰을 숨김 입력으로 받아 확인하고 **읽기 전용 상한**으로 키링에 저장한 뒤, 읽을 수 있는 페이지가 있는지 확인한다. Claude Code 등록은 명령을 보여 주고 `y`일 때만 한다(이미 등록돼 있으면 건드리지 않고, `claude` 명령이 없으면 출력만 한다). 이미 설정한 별칭은 토큰을 다시 묻지 않으므로 여러 번 실행해도 된다.

끝나면 그 폴더에서 Claude Code **새 세션**을 연다.

## 평소 사용

터미널 명령은 필요 없다. Claude Code에 말로 요청하면 된다.

- "notion-gate whoami 보여줘" — 지금 폴더에서 어느 워크스페이스에 어떤 권한이 있는지
- "팀 노션에서 '회의록' 검색해줘"
- "이 페이지 읽고 요약해줘: <Notion URL>"
- "이 데이터베이스에서 상태가 '진행 중'인 항목 보여줘: <URL>"
- (쓰기 권한이 있을 때) "이 페이지 아래에 오늘 회의록 페이지 만들어줘"

### 쓰기 권한 켜기

기본은 읽기 전용이다. 쓰려면 네 가지가 모두 필요하다.

1. Notion에서 Read·Insert·Update content를 켠 connection을 만들고 대상 페이지에 연결한다.
2. `npx -y notion-gate@0.2.0 setup team --max write --cap read_write` (그 토큰을 입력한다)
3. 프로젝트의 `.notion-gate.json`에서 `permission`을 `write`로 바꾼다. 쓸 위치를 좁히려면 [`write_parents`](#6-사용자-설정-프로젝트-notion-gatejson-approve)를 넣는다.
4. `npx -y notion-gate@0.2.0 approve`를 실행한다. 승인은 사람·PC마다 따로 한다.

> 이 문서와 프로그램 안내의 `notion-gate <명령>`은 전역 설치했을 때의 형태다. 설치 없이 `npx`로 시작했다면 `npx -y notion-gate@0.2.0 <명령>`으로 실행한다.

## 목차

1. [무엇인가, 왜 OAuth 호스팅 MCP가 아닌가](#1-무엇인가-왜-oauth-호스팅-mcp가-아닌가)
2. [위협 모델](#2-위협-모델)
3. [설치](#3-설치)
4. [통합 만들기와 페이지 연결](#4-통합-만들기와-페이지-연결)
5. [setup](#5-setup)
6. [사용자 설정, 프로젝트 `.notion-gate.json`, approve](#6-사용자-설정-프로젝트-notion-gatejson-approve)
7. [OS별 MCP 등록](#7-os별-mcp-등록)
8. [도구와 권한 매트릭스](#8-도구와-권한-매트릭스)
9. [whoami 읽는 법](#9-whoami-읽는-법)
10. [감사 로그](#10-감사-로그)
11. [Claude Code 권장 설정](#11-claude-code-권장-설정)
12. [문제 해결](#12-문제-해결)
13. [비밀 스캔](#13-비밀-스캔)

## 1. 무엇인가, 왜 OAuth 호스팅 MCP가 아닌가

- 워크스페이스마다 **내부 통합(internal integration) 토큰**을 쓰고 Notion REST API를 직접 부른다. 역할별로 토큰을 나눌 수 있다(읽기 전용 / 읽기·쓰기).
- 프로젝트 폴더의 `.notion-gate.json`으로 "이 폴더에서는 어느 워크스페이스를 어떤 권한까지" 쓰는지 정한다. 사용자 설정의 상한을 **좁히기만** 할 수 있다.
- 도구는 8개뿐이다. 영구 삭제·블록 삭제·본문 교체 도구는 없다.

공식 호스팅 Notion MCP는 OAuth 로그인만으로 쓸 수 있어 설정이 훨씬 간단하다. 워크스페이스를 둘 이상 쓰려고 서버를 이름만 바꿔 한 번 더 등록하는 방법도 직접 써 봤다(공식 문서에서 안내하는 기능인지는 확인하지 못했다). 여러 워크스페이스를 다루는 다른 도구(예: `multi-workspace-for-notion`)도 있다. notion-gate의 목적은 연결 수를 늘리는 것이 아니라 **폴더마다 워크스페이스를 정하고 권한을 좁히는 것**이라, 토큰 capability와 프로젝트 정책을 직접 다룬다.

## 2. 위협 모델

**gate는 보안 경계가 아니라 사고 방지 장치다.** 진짜 경계는 Notion 토큰의 capability와 통합에 연결한 페이지 범위다. 기본은 읽기 전용 토큰을 쓴다. 자세한 내용은 [SECURITY.md](SECURITY.md).

**notion-gate의 제한은 notion-gate를 거치는 접근에만 적용된다.** 같은 Claude Code 세션에 다른 Notion 연결(공식 MCP, claude.ai 커넥터 등)이 있으면 그 경로는 막지 않는다.

실효 권한 = `min(사용자 상한, 프로젝트 요청, 선언한 토큰 능력)`. `trash`는 상한과 요청이 둘 다 `trash`일 때만 생긴다.

## 3. 설치

Node.js 20 이상.

```sh
npm install -g notion-gate@0.2.0
notion-gate --version
```

**버전을 고정해 설치한다.** `npx -y notion-gate`처럼 버전 없이 실행하지 않는다. 실행할 때마다 그 시점의 최신 코드를 받아 토큰이 있는 프로세스에서 실행하게 된다.

소스에서 빌드해 쓰려면(개발·테스트는 Node 22 이상):

```sh
git clone https://github.com/hkjbrian/notion-gate.git
cd notion-gate
npm ci
npm run build
npm link   # 로컬 빌드를 notion-gate 명령으로 연결한다(레지스트리를 쓰지 않는다)
```

## 4. 통합 만들기와 페이지 연결

Notion 화면에서는 통합(integration)을 **connection**이라고 부른다. 만들려면 **워크스페이스 소유자**여야 한다.

1. [개발자 포털](https://app.notion.com/developers/connections) → **Developer connections** 탭 → **New connection**. 이름을 정하고 Authentication method는 **API token**을 고른 뒤 **Create connection**.
2. **Configuration** 탭에서 capability를 정한다. 읽기용은 **Read content만** 켠다. 쓰기용은 Read·Insert·Update content를 켠다. 같은 탭에서 **API token**을 확인한다(채팅·저장소에 붙여 넣지 말고 `setup`의 숨김 입력에만 넣는다).
3. 역할별로 따로 만든다. 예: `team-ro`, `team-rw`.
4. 접근할 페이지에서 `•••` → **Connections** → **+ Add connection**으로 추가한다. 하위 페이지에도 적용된다. 필요한 페이지만 연결한다.

개인 액세스 토큰(PAT)은 만든 사람 권한으로 동작하며 notion-gate는 받지 않는다.

## 5. setup

터미널(TTY)에서 실행한다. 토큰은 화면에 보이지 않게 입력받는다.

```sh
notion-gate setup team                                  # 상한 read, 토큰 능력 read
notion-gate setup team-rw --max write --cap read_write  # 상한이 read보다 크면 y/N 확인
```

`/users/me`로 토큰을 확인하고 workspace_id·이름을 보여 준 뒤 OS 키링에 저장한다. 내부 통합(owner = workspace) 토큰만 받는다.
`--cap`은 사용자가 **선언**하는 값이다. API로 토큰 capability를 확인할 방법이 없어서다.
같은 별칭에 `setup`을 다시 실행하면 토큰·상한·능력을 이번 값으로 덮어쓴다(`--max`·`--cap`을 생략하면 `read`). 폐기된 토큰을 바꿀 때도 이 명령을 쓴다.

## 6. 사용자 설정, 프로젝트 `.notion-gate.json`, approve

사용자 설정: `~/.config/notion-gate/config.json`(윈도우 `%APPDATA%\notion-gate\config.json`, `XDG_CONFIG_HOME`·`NOTION_GATE_CONFIG_DIR`로 바꿀 수 있음). setup이 관리한다.

프로젝트 파일(저장소 루트에 둔다, 커밋해도 된다 — 비밀이 없다):

```json
{
  "version": 1,
  "default": "team",
  "workspaces": {
    "team": { "workspace_id": "…", "permission": "write", "write_parents": ["<부모 페이지 ID>"] }
  }
}
```

- 감지 순서: `CLAUDE_PROJECT_DIR`(Claude Code가 stdio MCP 서버에 넘긴다) → MCP roots 첫 항목 → 작업 디렉터리. 거기서 위로 올라가며 **처음 찾은 파일 하나만** 쓴다. `.git`이 있는 디렉터리, 홈, 루트에서 멈춘다(홈·루트의 파일은 읽지 않는다).
- 파일이 없으면 모든 별칭이 `read`, 기본 별칭 없음(도구마다 `workspace` 인자 필요).
- `read`보다 큰 권한은 **사람이 승인해야** 생긴다: `notion-gate approve`(TTY 필요). 파일 내용이 바뀌면(SHA-256) 다시 승인할 때까지 `read`로 강등된다.
- `write_parents`: 쓰기를 허용할 **바로 위 부모** ID 목록. 생성은 부모 ID, 수정·휴지통·덧붙이기는 대상 페이지의 부모(또는 대상 자신)를 본다. **조상 재귀 검사는 하지 않는다**: 목록에 넣은 페이지의 손자 페이지는 거부된다. 거기에 쓰려면 그 바로 위 부모를 목록에 직접 넣는다. 없으면 토큰이 닿는 모든 페이지.

예시: [.notion-gate.example.json](.notion-gate.example.json) (`trash`는 꺼 둠).

## 7. OS별 MCP 등록

```sh
notion-gate install-mcp            # 현재 OS용 명령을 출력만 한다
notion-gate install-mcp --os windows --version 0.2.0
```

기본 형태는 `claude mcp add --scope user notion-gate -- notion-gate`다. 출력된 명령을 직접 실행한다. notion-gate가 Claude Code 설정을 바꾸는 경우는 하나뿐이다: `init`이 등록 명령을 보여 주고 사용자가 `y`로 답했을 때. 이미 등록돼 있으면 `init`도 건드리지 않는다.
`init`이 등록하는 명령은 실행 방식에 따라 다르다. `npx`로 실행했으면 버전을 고정한 `npx -y notion-gate@<버전>`(윈도우는 `cmd /c`를 앞에 붙임), 전역 설치나 소스 빌드면 `<node 경로> <dist/bin.js 경로>`(Homebrew의 node는 업그레이드해도 남는 `opt` 링크 경로를 쓴다).
윈도우에서 `cmd /c` 래퍼가 필요한지는 확인하지 못했다([docs/spike.md](docs/spike.md) ⑨).

### 업데이트와 제거

`npx`로 등록했다면 버전이 고정돼 있으므로, 새 버전은 등록을 다시 해야 적용된다(`<버전>`을 바꿔 넣는다).

```sh
claude mcp remove notion-gate -s user
claude mcp add --scope user notion-gate -- npx -y notion-gate@<버전>
```

완전히 지우는 명령은 아직 없다. 직접 지울 것은 네 가지다.

1. Claude Code 등록: `claude mcp remove notion-gate -s user`
2. 사용자 설정 `config.json`의 해당 별칭 항목([위치](#6-사용자-설정-프로젝트-notion-gatejson-approve))
3. OS 키링 항목: 서비스 이름 `notion-gate`, 계정 이름은 별칭(파일 폴백을 썼다면 같은 폴더의 `secrets.json`)
4. 더 쓰지 않는 connection은 Notion 개발자 포털에서 삭제

## 8. 도구와 권한 매트릭스

모든 도구는 `workspace` 인자(생략 시 프로젝트 기본 별칭)를 받는다.

| 도구 | 하는 일 | 필요 권한 | annotation |
|---|---|---|---|
| `whoami` | 별칭·권한·감지 근거 표(네트워크 없음) | 없음 | readOnly |
| `search` | 제목 검색. 제목·ID·URL·부모만 | read | readOnly |
| `fetch_page` | 속성 + 공식 `/markdown` 본문, 신뢰하지 않는 데이터 구분자로 감쌈, `next_cursor` | read | readOnly |
| `query_data_source` | data source 필터·정렬 조회. 첫 페이지에 속성 구조(이름·타입·선택지)를 함께 돌려주고, 필터가 거부되면 오류에 실제 속성을 붙인다. database ID면 data source가 하나일 때 자동 선택 | read | readOnly |
| `create_page` | 페이지·data source 아래 생성(write_parents 검사) | write | destructive: false |
| `append` | 블록 덧붙이기. 100블록 단위 순차 전송, 2,000자 분할 | write | destructive: false |
| `update_page` | 속성만 수정(`in_trash` 거부). 이전 값은 감사 로그에 | write | destructive: true |
| `trash_page` | `confirm_title`이 현재 제목과 같을 때만 휴지통으로(복원 가능) | trash | destructive: true |

오류는 `isError: true`와 `CODE: 메시지` 형식이다. 예: `PERMISSION_DENIED`, `UNAPPROVED_PROJECT`, `UNKNOWN_WORKSPACE`, `NO_DEFAULT_WORKSPACE`, `WORKSPACE_MISMATCH`, `PARENT_NOT_ALLOWED`, `TOKEN_MISSING`, `RATE_LIMITED`, `WRITE_UNCERTAIN`, `NOTION_<status>_<code>`, `POLICY_INVALID`, `WORKSPACE_INACTIVE`, `TITLE_MISMATCH`.

속도·재시도: 별칭마다 약 3 rps 큐. GET·search·query만 재시도(429/529/5xx, `Retry-After` 준수). **쓰기는 자동 재시도하지 않는다** — 네트워크 오류나 5xx로 끝나면 `WRITE_UNCERTAIN`을 돌려주니 대상을 다시 읽어 확인한다.

`Notion-Version`은 `2026-03-11`로 고정이다.

## 9. whoami 읽는 법

```
감지: env:CLAUDE_PROJECT_DIR /path/to/proj → /path/to/proj/.notion-gate.json
승인: 미승인
기본 별칭: team

별칭         workspace_id  workspace_name  owner      상한   요청   실효   토큰능력(선언)
team (기본)  …             Team A          workspace  write  write  read*  read_write
  * team: 프로젝트 파일 미승인 → write를 read로 강등(notion-gate approve)
```

- `*`는 실효 권한이 요청보다 낮다는 뜻이고 아래에 이유가 나온다.
- owner는 내부 통합이면 항상 `workspace`다. **토큰을 만든 사람이 누구인지는 API로 알 수 없어 표시하지 않는다.**
- 토큰 능력은 setup 때 선언한 값이다.

## 10. 감사 로그

`~/.local/state/notion-gate/audit.jsonl`(윈도우 `%LOCALAPPDATA%\notion-gate\audit.jsonl`, `XDG_STATE_HOME`·`NOTION_GATE_STATE_DIR`로 변경). whoami를 뺀 모든 도구 호출을 성공·거부·오류 모두 기록하고, 수정·휴지통 전에는 이전 제목·속성을 남긴다.
해시 체인으로 변조를 **탐지**만 한다(`notion-gate whoami --verify-audit`). 여러 Claude 세션이 동시에 쓰면 체인이 갈라질 수 있고 verify가 그 줄을 보고한다.

## 11. Claude Code 권장 설정

쓰기 도구는 자동 허용하지 않는다. 예를 들어 사용자 설정의 `permissions`에 다음처럼 둘 수 있다(notion-gate는 이 설정을 건드리지 않는다 — **안내만**):

```json
{
  "permissions": {
    "allow": ["mcp__notion-gate__whoami", "mcp__notion-gate__search", "mcp__notion-gate__fetch_page", "mcp__notion-gate__query_data_source"],
    "deny": ["mcp__notion-gate__trash_page"]
  }
}
```

`create_page`·`append`·`update_page`는 allow에 넣지 말고 매번 확인받는다.

## 12. 문제 해결

- **리눅스 키링 오류**(D-Bus/Secret Service 없음): gnome-keyring 등을 켜거나, 환경변수 `NOTION_GATE_TOKEN_<ALIAS>`(별칭 대문자, `-`는 `_`: `my-team` → `NOTION_GATE_TOKEN_MY_TEAM`)를 쓰거나, `config.json`에 `"allow_file_secrets": true`를 켜고 다시 setup.
- **429**: 읽기는 자동으로 기다렸다 재시도한다. 쓰기는 `RATE_LIMITED`로 끝나니 잠시 뒤 다시 한다.
- **`UNAPPROVED_PROJECT`**: 터미널에서 `notion-gate approve`.
- **`WORKSPACE_INACTIVE`**: 프로젝트 파일의 별칭이 내 설정에 없다. 그 폴더에서 `init`을 실행하거나 `notion-gate setup <별칭>`.
- **페이지가 안 보인다**: 그 페이지(또는 상위 페이지)에 connection을 추가했는지 확인한다(`•••` → Connections).
- **`npx`에서 `notion-gate: command not found`**: 이 저장소(`package.json`의 이름이 `notion-gate`) 안에서 실행한 경우다. 다른 폴더에서 실행한다.
- **`TOKEN_MISSING`**: `notion-gate setup <별칭>`. 로그는 stderr에 나오며 `NOTION_GATE_LOG_LEVEL=debug`로 자세히 볼 수 있다.
- 키링을 아예 쓰지 않으려면 `NOTION_GATE_DISABLE_KEYRING=1`.

## 13. 비밀 스캔

저장소에 토큰이 들어가지 않게 [gitleaks](https://github.com/gitleaks/gitleaks) 등을 pre-commit이나 CI에 둔다. 이 저장소 CI도 `ntn_…`/`secret_…` 패턴을 grep한다. 테스트의 가짜 토큰은 `ntn_TEST_…` 형태다.

## 개발

```sh
npm ci
npm run build && npm test
```

M0 조사 결과: [docs/spike.md](docs/spike.md). 실제 API 검증 항목: [docs/manual-checklist.md](docs/manual-checklist.md).

## 라이선스

MIT
