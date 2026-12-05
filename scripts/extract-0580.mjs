// 提取 0580 大纲 → 知识点 JSON（code/theme/title/content_en/tier）+ 定义术语
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { PDFParse } = require('pdf-parse');

const pdfPath = path.resolve(process.cwd(), '0580-syllabus.pdf');
const buf = fs.readFileSync(pdfPath);
const parser = new PDFParse({ data: buf });
const result = await parser.getText();
const text = result.text;
await parser.destroy();

// 主题映射（按章节号）
const THEMES = {
  '1': 'Number',
  '2': 'Algebra and graphs',
  '3': 'Coordinate geometry',
  '4': 'Geometry',
  '5': 'Mensuration',
  '6': 'Trigonometry',
  '7': 'Transformations and vectors',
  '8': 'Probability',
  '9': 'Statistics'
};

// 定位「Subject content」正文（第二个出现是正文，第一个是目录）
// 用「3 Subject content」行后
const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l);
const subjectIdx = lines.findIndex(l => /^3\s+Subject content$/.test(l));
const coreIdx = lines.findIndex((l, i) => i > subjectIdx && /^Core subject content$/.test(l));
const extIdx = lines.findIndex((l, i) => i > subjectIdx && /^Extended subject content$/.test(l));
console.log('subjectIdx', subjectIdx, 'coreIdx', coreIdx, 'extIdx', extIdx);

// 找到 Extended 区结束（List of formulas 之前）
const formulasIdx = lines.findIndex((l, i) => i > extIdx && /^List of formulas/.test(l));
console.log('formulasIdx', formulasIdx);

// 解析某一层（core/extended）：从 startIdx 到 endIdx
function parseTier(startIdx, endIdx, tier) {
  const items = [];
  let i = startIdx;
  while (i < endIdx) {
    const line = lines[i];
    // 知识点条目行：C1.1  Types of number  Notes and examples
    const m = line.match(/^([CE])(\d+)\.(\d+)\s+(.+?)\s+Notes and examples$/);
    if (m) {
      const chapter = m[2];
      const code = `${m[1]}${m[2]}.${m[3]}`;
      const title = m[4].replace(/\s*\(continued\)\s*$/i, '').trim();
      const theme = THEMES[chapter] || '';
      // 收集内容直到下一个条目或结束
      let contentLines = [];
      let j = i + 1;
      // 跳过 (continued) 的重复标题行
      while (j < endIdx) {
        const l2 = lines[j];
        if (/^[CE]\d+\.\d+\s+.+Notes and examples$/.test(l2)) break;
        if (/^(Extended subject content|Core subject content)$/.test(l2)) break;
        // 页眉/页脚/页码行跳过
        if (/Cambridge IGCSE Mathematics 0580 syllabus/.test(l2)) { j++; continue; }
        if (/Back to contents page/.test(l2)) { j++; continue; }
        if (/^-- \d+ of \d+ --$/.test(l2)) { j++; continue; }
        if (/^\d+\s+www\.cambridgeinternational\.org\/igcse$/.test(l2)) { j++; continue; }
        if (/^\d+$/.test(l2)) { j++; continue; }
        contentLines.push(l2);
        j++;
      }
      // 去掉内容尾部混入的列标题「Notes and examples」和重复条目标题
      let content = contentLines
        .filter(l => l !== 'Notes and examples')
        .filter(l => !/^[CE]\d+\.\d+\s+/.test(l))
        .join('\n')
        .trim();
      // 剔除尾部「N Theme (continued)」章节行
      content = content.replace(/\n?\d+\s+[A-Za-z][^\n]*\(continued\)\s*$/g, '');
      content = content.replace(/\n?\d+\s+[A-Za-z][^\n]*\(continued\)/g, '');
      // 清理 bullet 制表符（•\t→•\n 保留 bullet 符号为 "- " 更友好，或保留原始）
      // 保留原始符号，但把 "• \t" 归一为 "• " 并合并后续缩进行
      content = content.replace(/•\s*\t/g, '• ').trim();
      // 收集定义术语：bullet 项里的短语（作为大纲词汇候选）
      const termBullets = content.split(/\r?\n/)
        .map(l => l.replace(/^•\s+/, '').trim())
        .filter(l => l && l.length > 1 && l.length < 40 && /^[a-zA-Z ,()’-]+$/.test(l))
        .filter(l => !/^(Example tasks include|Identify and use|Understand and use|Calculate with|Write down|Work out|convert between|express|find the highest|find the lowest|Include|Includes|The following)/i.test(l));
      items.push({ code, theme, tier, title, content_en: content, terms: termBullets });
      i = j;
    } else {
      i++;
    }
  }
  return items;
}

const coreItems = parseTier(coreIdx + 1, extIdx, 'core');
const extItems = parseTier(extIdx + 1, formulasIdx, 'extended');

// 去重：Extended 包含 Core 的重复，用 code 去重，extended 覆盖（保留 extended 更全）
const byCode = new Map();
for (const it of coreItems) byCode.set(it.code, it);
for (const it of extItems) byCode.set(it.code, it);
const all = [...byCode.values()];

console.log('core items:', coreItems.length, 'extended items:', extItems.length, 'total unique:', all.length);

fs.writeFileSync(
  path.resolve(process.cwd(), 'scripts/0580-knowledge.json'),
  JSON.stringify(all, null, 2),
  'utf8'
);

// 汇总定义术语（去重，作为大纲词汇候选）
const termMap = new Map();
for (const it of all) {
  for (const t of it.terms || []) {
    const key = t.toLowerCase();
    if (!termMap.has(key)) termMap.set(key, { term: t, code: it.code, theme: it.theme });
  }
}
const terms = [...termMap.values()];
fs.writeFileSync(
  path.resolve(process.cwd(), 'scripts/0580-terms.json'),
  JSON.stringify(terms, null, 2),
  'utf8'
);

console.log('written scripts/0580-knowledge.json');
console.log('terms count:', terms.length);
console.log('sample:', JSON.stringify(all[0], null, 2));
