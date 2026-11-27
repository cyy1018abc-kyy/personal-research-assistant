#!/usr/bin/env node
/**
 * AssistantProfile 结构校验脚本（零依赖，仅使用 Node 内置模块，不引入 npm 包）。
 *
 * 用法：node profiles/tools/validate-profile.mjs <file...>
 *
 * 检查内容：
 *   1. 文件可解析为 JSON 对象；
 *   2. schema_version 为 "1.0"；
 *   3. primary_workflow 取值合法，且属于 enabled_workflows（跨字段约束，
 *      JSON Schema 无法表达动态成员关系，见 profiles/assistant-profile.schema.json）；
 *   4. enabled_workflows 为至少包含一项的数组且取值合法；
 *   5. requested_capabilities 只引用已声明能力（首版仅 evidence_report）；
 *   6. research_requirements 三项核心证据约束为 true，不能通过个性化关闭；
 *   7. runtime_binding_status 取值合法（unbound / bound / revoked）；
 *   8. data_handling_intent 四个必需键存在。
 *
 * 校验范围仅限上述结构字段；PASS 可作为 check_method=program_validated 的
 * 依据，但引用时需说明本范围。本脚本不检查偏好取值组合、资料真实性或运行状态；
 * 完整结构约束见 profiles/assistant-profile.schema.json（Draft 2020-12）。
 *
 * 逐文件输出 PASS / FAIL；任一文件未通过时以非零退出码结束。
 */

import { readFileSync } from "node:fs";

const SCHEMA_VERSION = "1.0";
const WORKFLOWS = ["document_reading", "topic_comparison", "topic_research"];
const DECLARED_CAPABILITIES = ["evidence_report"];
const BINDING_STATUSES = ["unbound", "bound", "revoked"];
const RESEARCH_REQUIREMENT_KEYS = [
  "citations_required",
  "distinguish_inference",
  "show_evidence_gaps",
];
const REQUIRED_INTENT_KEYS = [
  "starter_trial",
  "private_material_in_setup_chat",
  "future_runtime",
  "provider_fallback",
];

function validateProfile(profile) {
  const errors = [];

  if (typeof profile !== "object" || profile === null || Array.isArray(profile)) {
    return ["顶层必须是 JSON 对象"];
  }

  if (profile.schema_version !== SCHEMA_VERSION) {
    errors.push(
      `schema_version 必须为 ${JSON.stringify(SCHEMA_VERSION)}，实际为 ${JSON.stringify(
        profile.schema_version ?? null
      )}`
    );
  }

  const primary = profile.primary_workflow;
  if (!WORKFLOWS.includes(primary)) {
    errors.push(
      `primary_workflow 取值不合法：${JSON.stringify(primary ?? null)}，允许：${WORKFLOWS.join("、")}`
    );
  }

  const enabled = profile.enabled_workflows;
  if (!Array.isArray(enabled) || enabled.length < 1) {
    errors.push("enabled_workflows 必须是至少包含一项的数组");
  } else {
    for (const item of enabled) {
      if (!WORKFLOWS.includes(item)) {
        errors.push(
          `enabled_workflows 含不合法取值：${JSON.stringify(item)}，允许：${WORKFLOWS.join("、")}`
        );
      }
    }
    if (WORKFLOWS.includes(primary) && !enabled.includes(primary)) {
      errors.push(
        `primary_workflow（${JSON.stringify(primary)}）必须属于 enabled_workflows`
      );
    }
  }

  const capabilities = profile.requested_capabilities;
  if (!Array.isArray(capabilities)) {
    errors.push("requested_capabilities 必须是数组");
  } else {
    for (const item of capabilities) {
      if (!DECLARED_CAPABILITIES.includes(item)) {
        errors.push(
          `requested_capabilities 引用了未声明能力：${JSON.stringify(
            item
          )}；首版仅允许：${DECLARED_CAPABILITIES.join("、")}`
        );
      }
    }
  }

  const requirements = profile.research_requirements;
  if (typeof requirements !== "object" || requirements === null) {
    errors.push("research_requirements 必须是对象");
  } else {
    for (const key of RESEARCH_REQUIREMENT_KEYS) {
      if (requirements[key] !== true) {
        errors.push(
          `research_requirements.${key} 必须为 true，实际为 ${JSON.stringify(
            requirements[key] ?? null
          )}；核心证据约束不能关闭`
        );
      }
    }
  }

  if (!BINDING_STATUSES.includes(profile.runtime_binding_status)) {
    errors.push(
      `runtime_binding_status 取值不合法：${JSON.stringify(
        profile.runtime_binding_status ?? null
      )}，允许：${BINDING_STATUSES.join("、")}`
    );
  }

  const intent = profile.data_handling_intent;
  if (typeof intent !== "object" || intent === null) {
    errors.push("data_handling_intent 必须是对象");
  } else {
    const missing = REQUIRED_INTENT_KEYS.filter((key) => !(key in intent));
    if (missing.length > 0) {
      errors.push(`data_handling_intent 缺少必需键：${missing.join("、")}`);
    }
  }

  return errors;
}

function main() {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error("用法：node profiles/tools/validate-profile.mjs <file...>");
    console.error("示例：node profiles/tools/validate-profile.mjs profiles/example.json");
    process.exitCode = 2;
    return;
  }

  let failed = 0;
  for (const file of files) {
    let profile;
    try {
      const text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
      profile = JSON.parse(text);
    } catch (error) {
      console.log(`FAIL ${file}`);
      console.log(`  - 无法读取或解析为 JSON：${error.message}`);
      failed += 1;
      continue;
    }

    const errors = validateProfile(profile);
    if (errors.length === 0) {
      console.log(`PASS ${file}`);
    } else {
      console.log(`FAIL ${file}`);
      for (const message of errors) {
        console.log(`  - ${message}`);
      }
      failed += 1;
    }
  }

  if (failed > 0) {
    console.log(`\n结果：${failed}/${files.length} 个文件未通过校验。`);
    process.exitCode = 1;
  } else {
    console.log(`\n结果：全部 ${files.length} 个文件通过结构校验（仅覆盖上述结构字段）。`);
  }
}

main();
