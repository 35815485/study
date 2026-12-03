// Hono 上下文小工具（Pages 环境下 executionCtx 一定存在，本地单测可能没有）
export function execCtx(c) {
  try {
    return c.executionCtx;
  } catch (e) {
    return null;
  }
}
