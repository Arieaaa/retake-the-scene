import { test } from '@playwright/test';
import '../server/props.spec';

test.beforeEach(() => {
  if (process.env.RETAKE_LIVE_ALLOW_WRITES !== '1') throw new Error('道具玩法抽检会创建真实测试局；明确允许后设置 RETAKE_LIVE_ALLOW_WRITES=1。只读检查使用 --project=preflight。');
});