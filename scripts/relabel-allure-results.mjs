#!/usr/bin/env node
/**
 * @file 把 Allure 结果文件的顶级分类重写为「后端 / 前端单测 / 前端 E2E / 质量门禁」。
 *
 * 背景：后端 allure-pytest 自动写 `package="tests"`，前端 allure-vitest 自动写
 * `package="@daily-suite/web.tests.…"`，E2E 又混在前端结果里；而 Allure 3 的 Suites 树
 * 对带 `titlePath` 的结果优先按 `titlePath` 建树，顶上是项目名 `@daily-suite/web`，
 * 所以报告顶层无法一眼区分平台。CI 门禁结果（覆盖率 / 依赖审计）既不属于平台也不属于
 * 测试框架，单独归入「质量门禁」。
 *
 * 做法：CI 在合并前后端结果之后、`allure generate` 之前运行本脚本，按结果里的
 * `framework` 标签把 `parentSuite` 与 `package` 两个标签统一改写成固定顶层名：
 *   pytest     → 后端
 *   vitest     → 前端单测
 *   playwright → 前端 E2E
 *   gate       → 质量门禁（覆盖率 / 依赖审计等 CI 门禁，由
 *                `scripts/write-allure-gate-result.mjs` 写入）
 *
 * 注意：Allure 3 的 Suites 树对带 `titlePath` 的结果优先按 `titlePath` 建树，vitest 与
 * playwright 都会写这个字段，只改标签顶层仍会显示项目名 `@daily-suite/web`。因此脚本
 * 同时把 `titlePath` 收敛为 `[顶层名, suite]`，让树的第二层正好是原有的 `suite`。
 *
 * 其余字段（`suite`、`epic`、`feature`、`layer`、`severity`、`steps`、`attachments` 等）
 * 原样保留，因此四层标签模型不受影响。
 *
 * 幂等：已重写过的文件不再含有旧 `parentSuite`/`package`，再次运行会得到相同结果。
 *
 * 用法：node scripts/relabel-allure-results.mjs <结果目录>
 */

import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** 框架 → 顶层分类名。 */
const FRAMEWORK_TO_TOP_LEVEL = {
  pytest: '后端',
  vitest: '前端单测',
  playwright: '前端 E2E',
  gate: '质量门禁',
};

/** 需要被重写的标签名。 */
const REWRITTEN_LABELS = ['parentSuite', 'package'];

/**
 * 递归收集目录下的 Allure 结果文件。
 *
 * @param {string} dir 起始目录。
 * @returns {Promise<string[]>} 结果文件的绝对路径列表。
 */
async function collectResultFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  /** @type {string[]} */
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectResultFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith('-result.json')) {
      files.push(full);
    }
  }
  return files;
}

/**
 * 取结果对象里的 framework 标签值。
 *
 * @param {any} result Allure 结果对象。
 * @returns {string | undefined} 框架名，缺失时返回 undefined。
 */
function getFramework(result) {
  if (!Array.isArray(result?.labels)) {
    return undefined;
  }
  const label = result.labels.find((item) => item?.name === 'framework');
  return typeof label?.value === 'string' ? label.value : undefined;
}

/**
 * 重写单个结果对象的顶级分类。
 *
 * 除了 `parentSuite` / `package` 两个标签，还必须处理 `titlePath`：Allure 3 的
 * Suites 树对带 `titlePath` 的结果优先按 `titlePath` 建树（vitest / playwright 都会写
 * 这个字段），只改标签顶层仍会显示项目名 `@daily-suite/web`。因此把 `titlePath`
 * 收敛为 `[顶层名, suite]`，让树的第二层正好是原有的 `suite`（如 `test_auth`、
 * `todos store`、E2E spec 名）。
 *
 * @param {any} result Allure 结果对象（原地修改）。
 * @param {string} topLevel 目标顶层分类名。
 * @returns {void}
 */
function rewriteTopLevel(result, topLevel) {
  const labels = Array.isArray(result.labels) ? result.labels : [];
  const suite = labels.find((item) => item?.name === 'suite')?.value;
  result.labels = labels.filter((item) => !REWRITTEN_LABELS.includes(item?.name));
  result.labels.push({ name: 'parentSuite', value: topLevel });
  result.labels.push({ name: 'package', value: topLevel });

  if (Array.isArray(result.titlePath) && result.titlePath.length > 0) {
    const rest = result.titlePath[0] === topLevel ? result.titlePath.slice(1) : result.titlePath;
    result.titlePath = [topLevel, ...(typeof suite === 'string' && suite ? [suite] : rest)];
  }
}

/**
 * 主流程：读取目录 → 逐个重写 → 写回 → 打印统计。
 *
 * @returns {Promise<void>} 完成后结束。
 */
async function main() {
  const target = process.argv[2];
  if (!target) {
    console.error('用法：node scripts/relabel-allure-results.mjs <结果目录>');
    process.exitCode = 1;
    return;
  }

  const root = path.resolve(target);
  /** @type {string[]} */
  let files;
  try {
    files = await collectResultFiles(root);
  } catch (error) {
    console.error(`无法读取结果目录 ${root}：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
    return;
  }

  /** @type {Record<string, number>} */
  const stats = {};
  let skipped = 0;

  for (const file of files) {
    /** @type {any} */
    let result;
    try {
      result = JSON.parse(await readFile(file, 'utf-8'));
    } catch (error) {
      skipped += 1;
      console.warn(`警告：${file} 不是合法 JSON，已跳过（${error instanceof Error ? error.message : String(error)}）`);
      continue;
    }

    const framework = getFramework(result);
    const topLevel = framework ? FRAMEWORK_TO_TOP_LEVEL[framework] : undefined;
    if (!topLevel) {
      skipped += 1;
      console.warn(`警告：${file} 的 framework 标签为 ${framework ?? '(缺失)'}，不在映射内，已跳过`);
      continue;
    }

    rewriteTopLevel(result, topLevel);
    await writeFile(file, `${JSON.stringify(result, null, 2)}\n`, 'utf-8');
    stats[topLevel] = (stats[topLevel] ?? 0) + 1;
  }

  console.log(`处理目录：${root}`);
  console.log(`结果文件总数：${files.length}`);
  for (const [name, count] of Object.entries(stats)) {
    console.log(`  ${name}：${count}`);
  }
  console.log(`跳过：${skipped}`);
}

await main();
