# Security

## 무엇을 막고 무엇을 막지 않는가

**notion-gate는 보안 경계가 아니라 사고 방지 장치다.**

- 진짜 경계는 **Notion 통합 토큰의 capability**(읽기 / 삽입 / 수정)와 **그 통합에 연결한 페이지 범위**다. notion-gate가 무엇을 하든 토큰이 할 수 있는 일은 할 수 있고, 토큰이 못 하는 일은 못 한다.
- notion-gate는 같은 사용자 계정으로 실행되는 로컬 프로세스다. 그 계정에서 코드를 실행할 수 있는 누구든(악성 패키지, 다른 프로그램, 프롬프트 인젝션에 넘어간 에이전트가 셸을 쓸 수 있는 경우) 설정 파일을 고치거나, 키링에서 토큰을 꺼내거나, Notion API를 직접 부를 수 있다.
- 프로젝트 승인(`approve`)과 권한 상한은 "이 폴더에서 일하던 에이전트가 실수로 다른 워크스페이스에 쓰는 일", "프로젝트 파일 한 줄이 바뀌어 조용히 권한이 넓어지는 일"을 막는다. 악의적인 로컬 공격자를 막지 않는다.
- 제한은 notion-gate를 거치는 접근에만 적용된다. 같은 세션에 다른 Notion 연결(공식 MCP, claude.ai 커넥터 등)이 있으면 그 경로의 쓰기·삭제는 막지 않는다.
- 감사 로그의 해시 체인은 변조를 **탐지**만 한다. 파일을 쓸 수 있는 사람은 체인을 처음부터 다시 만들 수 있다.

## 권장

1. **기본은 읽기 전용 토큰.** 쓰기가 필요한 워크스페이스에만 읽기·쓰기 토큰을 따로 만든다.
2. 통합에는 필요한 페이지만 연결한다. 워크스페이스 전체를 연결하지 않는다.
3. Claude Code에서 쓰기 도구(`create_page`, `append`, `update_page`, `trash_page`)를 자동 허용하지 않는다.
4. 버전을 고정해 설치한다(`npm install -g notion-gate@0.2.0`). `npx -y notion-gate`처럼 버전 없이 등록하지 않는다.
5. 저장소에 토큰이 들어가지 않게 gitleaks 같은 비밀 스캐너를 쓴다.

## 토큰 취급

- 토큰은 OS 키링(macOS Keychain, Windows Credential Manager, Linux Secret Service)에 저장한다. 키링을 쓸 수 없으면 환경변수 `NOTION_GATE_TOKEN_<ALIAS>`, 마지막으로 사용자가 `allow_file_secrets: true`를 켰을 때만 파일(`secrets.json`, POSIX 0600)에 둔다. 윈도우에서는 파일 권한 0600이 적용되지 않는다.
- 로그·오류 메시지·감사 로그는 `ntn_…`, `secret_…`, `Bearer …` 패턴을 가린다. HTTP 헤더는 로그에 남기지 않는다.
- stdout에는 MCP 프레임만 쓴다. 로그는 전부 stderr.

## 취약점 신고

공개 이슈에 토큰이나 실제 페이지 ID를 붙이지 않는다. 저장소의 GitHub Security Advisory("Report a vulnerability")로 비공개 신고한다.
