import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 20000,
    // 테스트는 실제 사용자 홈·키링을 건드리지 않는다. 각 테스트가 임시 디렉터리를 주입한다.
    env: { NOTION_GATE_DISABLE_KEYRING: '1' },
  },
});
