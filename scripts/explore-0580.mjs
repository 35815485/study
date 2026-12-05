// 临时探索脚本：从 0580 大纲 PDF 提取文本，观察结构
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

// 全文本
fs.writeFileSync(path.resolve(process.cwd(), 'scripts/0580-full.txt'), text, 'utf8');

// 找到「Subject content」开始的区域（知识点部分通常在 Subject content / Syllabus content 后）
const idx = text.indexOf('Subject content');
console.log('Subject content index:', idx);
const idx2 = text.indexOf('Syllabus content');
console.log('Syllabus content index:', idx2);

console.log('total length:', text.length);
console.log('--- first 500 chars ---');
console.log(text.slice(0, 500));
