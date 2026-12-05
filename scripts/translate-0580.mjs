// 批量翻译 0580 知识点 content_en + 术语 → 中文，产出最终导入 JSON
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const knowledge = JSON.parse(fs.readFileSync(
  path.resolve(process.cwd(), 'scripts/0580-knowledge.json'), 'utf8'));
const terms = JSON.parse(fs.readFileSync(
  path.resolve(process.cwd(), 'scripts/0580-terms.json'), 'utf8'));

// MyMemory 翻译（限速 1 次/秒）
async function translate(text) {
  const q = encodeURIComponent(text);
  const url = `https://api.mymemory.translated.net/get?q=${q}&langpair=en|zh-CN`;
  const res = await fetch(url);
  const data = await res.json();
  if (data && data.responseData && data.responseData.translatedText) {
    return data.responseData.translatedText;
  }
  return '';
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 翻译 content_en（整段），生成 content_cn
const items = [];
let idx = 0;
for (const it of knowledge) {
  idx++;
  let cn = '';
  try {
    cn = await translate(it.content_en);
  } catch (e) { cn = ''; }
  items.push({ ...it, content_cn: cn });
  process.stdout.write(`\r翻译知识点 ${idx}/${knowledge.length} ...`);
  await sleep(1100);
}
console.log('');

// 翻译术语（去重）
const termMap = new Map();
for (const it of knowledge) for (const t of it.terms || []) {
  const k = t.toLowerCase().replace(/\s+/g, ' ').trim();
  if (k && k.length > 1 && k.length < 60 && !termMap.has(k)) termMap.set(k, t);
}
const termItems = [];
let tidx = 0;
for (const en of termMap.values()) {
  tidx++;
  let cn = '';
  try { cn = await translate(en); } catch (e) { cn = ''; }
  termItems.push({ term: en, definition_cn: cn });
  process.stdout.write(`\r翻译术语 ${tidx}/${termMap.size} ...`);
  await sleep(1100);
}
console.log('');

const out = { code: '0580', subject: 'math', items, terms: termItems };
fs.writeFileSync(
  path.resolve(process.cwd(), 'scripts/0580-final.json'),
  JSON.stringify(out, null, 2), 'utf8');
console.log('written scripts/0580-final.json  items:', items.length, 'terms:', termItems.length);
