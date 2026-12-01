#!/usr/bin/env node
/**
 * @file 把 CI 门禁结果（覆盖率、依赖审计等）写成一条 Allure 结果，并把原始报告作为附件聚合进结果目录。
 *
 * 背景：覆盖率与依赖审计不是测试用例，各自的工具不会产出 Allure 结果。为了让报告里也能
 * 看到「门禁是否通过」以及原始 JSON/文本报告，CI 在各门禁步骤之后调用本脚本，
 * 生成一个 `framework=gate` 的结果文件（`*-result.json`），附件复制进同一结果目录。
 * 之后 `scripts/relabel-allure-results.mjs` 会按 `framework=gate` 把顶层分类重写为
 * 「质量门禁」，与后端 / 前端单测 / 前端 E2E 并列。
 *
 * 用法：
 *   node scripts/write-allure-gate-result.mjs <name> <status> <resultsDir> <attachFile> [<attachFile>...]
 *
 * - name：门禁用例名，如「前端覆盖率（vitest）」「前端依赖审计（pnpm audit）」；
 * - status：`passed` / `failed`，也接受退出码（`0` 视为通过，非 0 视为失败）；
 * - resultsDir：Allure 结果目录，不存在会自动创建；
 * - attachFile：要附上的原始报告文件，可多个；文件不存在时跳过并打印警告。
 *
 * layer / severity 按 name 推断：名称含「审计」或 audit 视为安全门禁
 * （`security` + `critical`），其余按单测门禁（`unit` + `normal`）。
 * 也可用环境变量 `ALLURE_GATE_LAYER` / `ALLURE_GATE_SEVERITY` 显式覆盖。
 *
 * 脚本零依赖，只用 Node 内置模块，`node --check` 可直接校验。
 */

import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** 门禁结果固定顶层分类，与 relabel 脚本的映射保持一致。 */
const TOP_LEVEL = '质量门禁';

const USAGE =
  '用法：node scripts/write-allure-gate-result.mjs <name> <status> <resultsDir> <attachFile> [<attachFile>...]';

/**
 * 把 CLI 传入的状态归一为 Allure 的 `passed` / `failed`。
 *
 * @param {string} raw 原始状态文本（可为退出码）。
 * @returns {'passed' | 'failed'} 归一后的状态。
 * @throws {Error} 无法识别时抛出，由调用方转为用法错误。
 */
function normalizeStatus(raw) {
  const value = String(raw).trim().toLowerCase();
  if (['passed', 'pass', 'success', 'ok'].includes(value)) {
    return 'passed';
  }
  if (['failed', 'fail', 'error', 'broken'].includes(value)) {
    return 'failed';
  }
  if (/^\d+$/.test(value)) {
    return Number(value) === 0 ? 'passed' : 'failed';
  }
  throw new Error(`无法识别的状态「${raw}」，请传 passed / failed 或退出码`);
}

/**
 * 用名称做稳定哈希，保证同一门禁跨运行可趋势化。
 *
 * @param {string} name 门禁用例名。
 * @returns {string} md5 十六进制摘要。
 */
function stableHash(name) {
  return createHash('md5').update(name, 'utf8').digest('hex');
}

/**
 * 按门禁名称推断 layer，可用环境变量覆盖。
 *
 * @param {string} name 门禁用例名。
 * @returns {'security' | 'unit'} Allure layer 值。
 */
function resolveLayer(name) {
  const override = process.env['ALLURE_GATE_LAYER'];
  if (override) {
    return override;
  }
  return /审计|audit/i.test(name) ? 'security' : 'unit';
}

/**
 * 按门禁名称推断 severity，可用环境变量覆盖。
 *
 * @param {string} name 门禁用例名。
 * @returns {'critical' | 'normal'} Allure severity 值。
 */
function resolveSeverity(name) {
  const override = process.env['ALLURE_GATE_SEVERITY'];
  if (override) {
    return override;
  }
  return /审计|audit/i.test(name) ? 'critical' : 'normal';
}

/**
 * 按扩展名推断附件 MIME 类型。
 *
 * @param {string} file 附件路径。
 * @returns {string} MIME 类型。
 */
function guessMimeType(file) {
  return path.extname(file).toLowerCase() === '.json' ? 'application/json' : 'text/plain';
}

/**
 * 判断路径是否为存在的文件。
 *
 * @param {string} file 待检查路径。
 * @returns {Promise<boolean>} 存在且是普通文件时返回 true。
 */
async function isFile(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/**
 * 把附件复制进结果目录并生成 Allure attachment 描述。
 *
 * @param {string} source 原始附件路径。
 * @param {string} resultsDir 结果目录绝对路径。
 * @returns {Promise<{ name: string, source: string, type: string } | undefined>}
 *   复制成功返回 attachment 对象，源文件缺失返回 undefined。
 */
async function attachFile(source, resultsDir) {
  if (!(await isFile(source))) {
    console.warn(`警告：附件不存在，已跳过：${source}`);
    return undefined;
  }
  const basename = path.basename(source);
  const copiedName = `${randomUUID()}-${basename}`;
  await copyFile(source, path.join(resultsDir, copiedName));
  return { name: basename, source: copiedName, type: guessMimeType(source) };
}

/**
 * 主流程：解析参数 → 复制附件 → 写结果 JSON。
 *
 * @returns {Promise<void>} 完成后结束。
 */
async function main() {
  const [name, rawStatus, resultsDirArg, ...attachFiles] = process.argv.slice(2);
  if (!name || !rawStatus || !resultsDirArg) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }

  let status;
  try {
    status = normalizeStatus(rawStatus);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }

  const resultsDir = path.resolve(resultsDirArg);
  await mkdir(resultsDir, { recursive: true });

  const attachments = [];
  for (const file of attachFiles) {
    const attachment = await attachFile(path.resolve(file), resultsDir);
    if (attachment) {
      attachments.push(attachment);
    }
  }

  const now = Date.now();
  const hash = stableHash(name);
  const result = {
    uuid: randomUUID(),
    name,
    status,
    stage: 'finished',
    start: now,
    stop: now,
    fullName: `${TOP_LEVEL}/${name}`,
    testCaseId: hash,
    historyId: hash,
    labels: [
      { name: 'framework', value: 'gate' },
      { name: 'epic', value: '基础设施' },
      { name: 'feature', value: 'CI 门禁' },
      { name: 'layer', value: resolveLayer(name) },
      { name: 'severity', value: resolveSeverity(name) },
      { name: 'parentSuite', value: TOP_LEVEL },
      { name: 'package', value: TOP_LEVEL },
      { name: 'suite', value: name },
    ],
    titlePath: [TOP_LEVEL, name],
    attachments,
  };

  const file = path.join(resultsDir, `${result.uuid}-result.json`);
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`, 'utf-8');

  console.log(`已写入门禁结果：${file}`);
  console.log(`  name=${name} status=${status} 附件=${attachments.length}`);
}

await main();
