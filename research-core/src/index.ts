// Research Core 当前已实现的公共 API 汇总。
// 范围：码点 span、引文 hash、锚点跨字段校验工具、§8.3 错误码、
// 存储与资料层（P2）、证据/依赖/快照/报告纯逻辑（P3/P4）、操作记录与幂等（P5）、
// 以及端到端最小切片（Markdown 解析、证据存储接线、渲染、产物复核、计划执行器）。
// 不含宿主适配、完整验证服务 V0–V4 与检索（见 research-core/README.md）。

export * from './errors.ts';
export * from './hash.ts';
export * from './spans.ts';
export * from './types.ts';
export * from './anchor.ts';
export * from './canonical.ts';
export * from './evidence.ts';
export * from './dependencies.ts';
export * from './snapshot.ts';
export * from './report.ts';
export * from './storage.ts';
export * from './schema.ts';
export * from './content.ts';
export * from './sources.ts';
export * from './operations.ts';
export * from './parse/markdown.ts';
export * from './render/markdown.ts';
export * from './research/store.ts';
export * from './research/check.ts';
export * from './research/run-plan.ts';
