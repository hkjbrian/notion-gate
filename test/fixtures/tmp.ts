import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 테스트 전용 임시 디렉터리(실제 사용자 홈을 쓰지 않는다). realpath로 맞춰 macOS /private 차이를 없앤다. */
export function tmpDir(prefix = 'ng-'): string {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}
