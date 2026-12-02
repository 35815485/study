// JWT 认证中间件
const jwt = require('jsonwebtoken');

// 在生产环境应该用环境变量，这里用一个固定值够用了
const JWT_SECRET = process.env.JWT_SECRET || 'vocab-app-secret-key-2024';

function auth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: '未登录' });
  }

  const token = authHeader.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.userId = decoded.userId;
    next();
  } catch (e) {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }
}

function signToken(userId) {
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: '30d' });
}

module.exports = { auth, signToken, JWT_SECRET };
