# `notion-gate init` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 처음 쓰는 사람이 명령 하나로 토큰 저장, 접근 확인, Claude Code 등록까지 끝낸다.

**Architecture:** `setup`의 저장 로직을 함수로 빼서 `init`이 재사용한다. 등록은 `claude` 실행기를 주입받는 별도 모듈로 둔다.

**Tech Stack:** TypeScript, vitest, 기존 `CliIO`·`FakeClient`.

**Spec:** `docs/superpowers/specs/2026-12-03-init-command-design.md`

## Global Constraints

- 버전 `0.2.0` (`package.json`, `package-lock.json`, `src/version.ts` 일치).
- 새 런타임 의존성 없음. `console.log` 금지(`CliIO`만).
- 토큰은 숨김 입력으로만 받고, 출력·명령 인자·파일(키링 폴백 제외)에 남기지 않는다.
- 외부 프로세스는 셸 없이 인자 배열로 실행한다.
- Claude Code 등록은 사용자가 `y`로 답했을 때만.
- 커밋은 사용자가 요청할 때 한다(각 태스크에서 커밋하지 않는다).

## Review Focus

1. 프로젝트 파일이 `write`를 요청해도 `init`은 상한을 올리지 않고 방법만 안내한다 (Task 1).
2. 이미 상한이 더 높은 별칭을 다시 `init`해도 낮추지 않는다 (Task 1).
3. 저장된 토큰이 폐기·만료된 상태로 다시 실행하면 죽지 않고 새 토큰을 묻는다 (Task 1).
4. 잘못된 토큰·네트워크 오류: 저장하지 않고 종료 코드 1, 토큰이 출력되지 않는다 (Task 1).
5. 경로에 공백이 있는 node·설치 위치(윈도우 `Program Files`): 인자 배열은 그대로, 보여 주는 명령은 따옴표 (Task 2).

---

### Task 1: init 핵심 흐름

**Files:** Modify `src/cli/setup.ts` · Create `src/cli/init.ts`, `test/unit/init.test.ts`

**Interfaces:**
- Produces (`setup.ts`): `makeSecretStore(cfg: UserConfig, d: SetupDeps, io: CliIO): SecretStore`, `storeWorkspace(alias: string, token: string, me: Me, perms: { max: Perm; cap: DeclaredCap }, d: SetupDeps, io: CliIO): TokenSource` — `setupCmd` 동작은 그대로.
- Produces (`init.ts`):
  - `interface InitDeps extends SetupDeps { home: string; cwd: string; fs: FsProbe & { readFile(p: string): string; createFile(p: string, content: string): void }; claude: ClaudeCli; self: SelfInfo }`
  - `initCmd(io: CliIO, d: InitDeps): Promise<number>` — 0 성공, 1 실패, 2 TTY 아님/잘못된 입력.

- [ ] 실패하는 테스트: TTY 아니면 2, 아무것도 저장하지 않음
- [ ] 실패하는 테스트: 프로젝트 파일의 기본 별칭을 `read`/`read`로 저장, 종료 0
- [ ] 실패하는 테스트: 파일의 workspace_id와 토큰의 워크스페이스가 다르면 저장하지 않고 1
- [ ] 실패하는 테스트: 내부 통합이 아니면(owner `user`) 저장하지 않음
- [ ] 실패하는 테스트: `me()`가 던지면 1, 저장 없음, 모든 출력에 토큰 없음
- [ ] 실패하는 테스트: 이미 설정·토큰·워크스페이스가 맞으면 토큰을 묻지 않고, 상한 `write`를 유지
- [ ] 실패하는 테스트: 저장된 토큰의 `me()`가 실패하면 새 토큰을 묻는다
- [ ] 실패하는 테스트: 파일이 `write`를 요청하면 `setup <별칭> --max write --cap read_write`와 `approve` 안내, 저장은 `read`
- [ ] 실패하는 테스트: 파일의 두 번째 별칭은 `y`일 때만 설정
- [ ] 실패하는 테스트: 파일이 없으면 별칭(빈 입력 → `team`)을 묻고, `y`면 git 루트에 읽기 전용 파일 생성. 홈 디렉터리에는 만들지 않음. 잘못된 별칭은 2
- [ ] 실패하는 테스트: 파일 형식이 틀리면 1, 저장·등록 없음
- [ ] 실패하는 테스트: 검색 결과 0개면 연결 방법 안내 후 Enter로 재확인, `s`면 건너뜀. 검색 오류는 경고 후 계속
- [ ] `initCmd` 구현, `npx vitest run test/unit/init.test.ts` 통과

### Task 2: Claude Code 등록

**Files:** Create `src/cli/register.ts`, `test/unit/register.test.ts` · Modify `src/cli/init.ts`

**Interfaces:**
- `interface SelfInfo { nodePath: string; binPath: string; version: string }`
- `interface ClaudeCli { available(): boolean; isRegistered(name: string): boolean; run(args: string[]): { ok: boolean; output: string } }`
- `serverCommand(self: SelfInfo, platform: string): string[]` — `binPath`가 `_npx` 아래면 `['npx','-y','notion-gate@<v>']`(win32는 앞에 `'cmd','/c'`), 아니면 `[nodePath, binPath]`.
- `registrationArgs(self, platform): string[]` — `['mcp','add','--scope','user','notion-gate','--', ...serverCommand]`
- `formatCommand(args: string[]): string` — `claude …`, 공백·따옴표가 있는 인자는 큰따옴표.
- `registerWithClaude(io, claude, self, platform): Promise<number>`
- `realClaudeCli(): ClaudeCli` — `spawnSync('claude', args)` 셸 없이.

- [ ] 실패하는 테스트: 위 세 순수 함수(npx/전역, 윈도우, 공백 경로)
- [ ] 실패하는 테스트: `claude` 없음 → 명령만 출력, 0
- [ ] 실패하는 테스트: 이미 등록됨 → 실행하지 않고 `claude mcp remove notion-gate -s user` 안내, 0
- [ ] 실패하는 테스트: `n` → 실행 안 함, `y` → `registrationArgs` 그대로 실행
- [ ] 실패하는 테스트: 실행 실패 → 출력과 명령을 보여 주고 1
- [ ] 구현하고 `initCmd` 끝에서 호출, 테스트 통과

### Task 3: CLI 연결, 문서, 0.2.0

**Files:** Modify `src/cli/index.ts`, `src/version.ts`, `package.json`, `package-lock.json`, `README.md`, `SECURITY.md`, `docs/manual-checklist.md`, `test/unit/cli.test.ts`

- [ ] 실패하는 테스트: `runCli(['init'])`가 TTY 아니면 2, `--help`에 `notion-gate init`
- [ ] `init` 명령 연결(`binPath`는 `import.meta.url`에서 `../bin.js`)
- [ ] 버전 `0.2.0`: `npm version 0.2.0 --no-git-tag-version` 후 `src/version.ts` 수정, 스냅샷 갱신
- [ ] README: "빠른 시작" 추가(`npx -y notion-gate@0.2.0 init`), 설치 절의 버전, Claude Code 설정 원칙 문구. SECURITY의 버전. 수동 체크리스트에 init 실환경 항목

### Task 4: 검증

- [ ] `npm run build && npm test` 전부 통과
- [ ] `npm pack` 산출물을 임시 prefix에 설치, `--version`이 `0.2.0`, `init`이 비TTY에서 2
- [ ] `_npx` 판별: 임시 npm 캐시로 tarball을 `npm exec` 실행했을 때 경로에 `_npx`가 들어가는지 확인
- [ ] 토큰 형태 문자열·팀 ID가 저장소와 패키지에 없음
