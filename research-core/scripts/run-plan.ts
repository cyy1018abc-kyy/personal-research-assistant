// 命令行入口：执行一个研究计划，输出带引用的 Markdown 报告。
//
//   node scripts/run-plan.ts <plan.json> [--out <dir>]
//
// 默认输出到 data/runs/<时间戳>/（data/ 已被 .gitignore 排除），包含 research.db、objects/ 与 report.md。
// 复核发现问题时以退出码 2 结束，并打印每条 finding。

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { initializeSchema } from '../src/schema.ts';
import { openDatabase } from '../src/storage.ts';
import { loadPlan, runPlan } from '../src/research/run-plan.ts';

const args = process.argv.slice(2);
const planPath = args.find((a) => !a.startsWith('--'));
const outIndex = args.indexOf('--out');
if (!planPath) {
  console.error('用法：node scripts/run-plan.ts <plan.json> [--out <dir>]');
  process.exit(1);
}
const outDir = resolve(
  outIndex >= 0 && args[outIndex + 1] ? (args[outIndex + 1] as string) : join('data', 'runs', new Date().toISOString().replace(/[:.]/g, '-')),
);
mkdirSync(outDir, { recursive: true });

const db = openDatabase(join(outDir, 'research.db'));
try {
  await initializeSchema(db);
  const { plan, baseDir } = loadPlan(planPath);
  const result = await runPlan(db, join(outDir, 'objects'), plan, baseDir);
  const reportPath = join(outDir, 'report.md');
  writeFileSync(reportPath, result.markdown, 'utf8');

  const c = result.counts;
  console.log(`资料 ${c.sources} 份 · 原文块 ${c.blocks} · 结论 ${c.claims} · 锚点 ${c.anchors} · 引用 ${c.citations}`);
  console.log(`快照 ${result.snapshot.snapshot_id}（manifest ${result.snapshot.sealed_manifest_hash?.slice(0, 12)}）`);
  console.log(`报告 ${reportPath}`);
  if (result.findings.length > 0) {
    console.log(`复核未通过：${result.findings.length} 项`);
    for (const f of result.findings) {
      console.log(`  [${f.layer}] ${f.code} ${f.message}`);
    }
    process.exitCode = 2;
  } else {
    console.log('复核通过：锚点逐字核对、hash 绑定、正文引用与清单一致（不含语义复核）');
  }
} finally {
  db.close();
}
