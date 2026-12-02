// 遗忘曲线复习间隔表（单位：小时）
// level 0 = 刚学完，还没复习过
const REVIEW_INTERVALS_HOURS = [
  0,      // level 0: 刚学完，立即就可以复习（闪卡阶段）
  0.083,  // level 1: 5 分钟后
  0.5,    // level 2: 30 分钟后
  12,     // level 3: 12 小时后
  24,     // level 4: 1 天后
  48,     // level 5: 2 天后
  96,     // level 6: 4 天后
  168,    // level 7: 7 天后
  360     // level 8: 15 天后（最后一级，掌握）
];

function getNextReviewTime(level) {
  const intervalHours = REVIEW_INTERVALS_HOURS[Math.min(level, 8)];
  const intervalMs = intervalHours * 60 * 60 * 1000;
  return new Date(Date.now() + intervalMs).toISOString();
}

// 答对：升级；答错：降级（最低 level 1）
function updateLevel(level, isCorrect) {
  if (isCorrect) {
    return Math.min(level + 1, 8);
  } else {
    return Math.max(level - 1, 1);
  }
}

module.exports = { REVIEW_INTERVALS_HOURS, getNextReviewTime, updateLevel };
