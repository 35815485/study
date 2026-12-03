// 认证：PBKDF2 密码哈希（Web Crypto）+ JWT（jose）
import { SignJWT, jwtVerify } from 'jose';
import { first } from './db.js';

const ITERATIONS = 100000;
const KEY_LEN_BITS = 256;
const TOKEN_TTL = '30d';

const encoder = new TextEncoder();

function toB64(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

function fromB64(text) {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']
  );
  return crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    KEY_LEN_BITS
  );
}

// 格式：pbkdf2$迭代次数$盐(base64)$哈希(base64)
// 迭代次数可用环境变量 PBKDF2_ITERATIONS 覆盖（默认 10 万；万一免费版 CPU 超限可调低）
export async function hashPassword(env, password) {
  const iterations = Number(env && env.PBKDF2_ITERATIONS) || ITERATIONS;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(password, salt, iterations);
  return `pbkdf2$${iterations}$${toB64(salt)}$${toB64(bits)}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]) || ITERATIONS;
  const salt = fromB64(parts[2]);
  const expected = fromB64(parts[3]);
  const actual = new Uint8Array(await pbkdf2(password, salt, iterations));
  if (actual.length !== expected.length) return false;
  // 定长比较，避免时序侧信道
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

function secret(env) {
  return encoder.encode(env.JWT_SECRET || 'vocab-app-secret-key-2024');
}

export async function signToken(env, userId) {
  return new SignJWT({ userId })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(TOKEN_TTL)
    .sign(secret(env));
}

export async function verifyToken(env, token) {
  const { payload } = await jwtVerify(token, secret(env));
  return payload;
}

// Hono 中间件：校验登录态
export async function requireAuth(c, next) {
  const header = c.req.header('Authorization') || '';
  if (!header.startsWith('Bearer ')) {
    return c.json({ error: '未登录' }, 401);
  }
  try {
    const payload = await verifyToken(c.env, header.slice(7));
    c.set('userId', payload.userId);
  } catch (e) {
    return c.json({ error: '登录已过期，请重新登录' }, 401);
  }
  await next();
}

// Hono 中间件：仅管理员
export async function requireAdmin(c, next) {
  const u = await first(c.env.DB, 'SELECT id, role FROM users WHERE id = ?', [c.get('userId')]);
  if (!u) return c.json({ error: '用户不存在' }, 401);
  if (u.role !== 'admin') return c.json({ error: '仅管理员可执行此操作' }, 403);
  await next();
}
