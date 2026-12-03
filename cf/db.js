// D1 数据访问封装
// 与原 sql.js 版本的 query / queryOne / run / runInsert / runCheck 一一对应

export async function all(db, sql, params = []) {
  const res = await db.prepare(sql).bind(...params).all();
  return res.results || [];
}

export async function first(db, sql, params = []) {
  return (await db.prepare(sql).bind(...params).first()) || null;
}

export async function run(db, sql, params = []) {
  const res = await db.prepare(sql).bind(...params).run();
  return res.meta || { changes: 0, last_row_id: null };
}

// 插入并返回自增 ID
export async function insert(db, sql, params = []) {
  const meta = await run(db, sql, params);
  return meta.last_row_id;
}

// D1 对单次 batch 的语句数有上限，按 25 条一组提交
// 每条语句需先用 db.prepare(sql).bind(...) 构造好
export async function batch(db, statements, chunkSize = 25) {
  const list = (statements || []).filter(Boolean);
  for (let i = 0; i < list.length; i += chunkSize) {
    await db.batch(list.slice(i, i + chunkSize));
  }
  return list.length;
}
