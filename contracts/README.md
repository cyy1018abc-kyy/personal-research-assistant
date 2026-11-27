# 契约包（contracts）

本目录是《个人研究与知识管理智能体：详细方案 v0.2》§12 工程拆解中 **P0「契约冻结」** 工作包的产物。P0 工作包的可检查产物为：对象字典、anchor schema、报告节点与错误码。

**当前状态：契约冻结文档。** 本目录只冻结结构、字段与语义约定，不代表 Research Core 的服务、数据库、解析器或接口已实现。实现状态以 [PROJECT_MANIFEST.json](../PROJECT_MANIFEST.json) 与 [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) 的诚实状态记录为准。

## 目录布局

| 路径 | 内容 | 对应 v0.2 章节 |
| --- | --- | --- |
| [schemas/evidence-anchor.schema.json](schemas/evidence-anchor.schema.json) | EvidenceAnchor 契约 schema（JSON Schema Draft 2020-12），自附录 A 原样移植 | 附录 A |
| [schemas/evidence-anchor.schema.notes.md](schemas/evidence-anchor.schema.notes.md) | schema 边界说明：跨字段与外部对象约束不在 JSON Schema 内表达 | 附录 A 末段、§4.1、§10 |
| [examples/evidence-anchor-demo.json](examples/evidence-anchor-demo.json) | 示例锚点（演示数据，不代表真实来源） | §9.1 |
| [../docs/contracts/object-dictionary.md](../docs/contracts/object-dictionary.md) | 对象字典：字段表、写入口径与不变量 | §3.1、§3.4、§4、§5.1、§6.2、§6.5、§7.4、§8.1 |
| [../docs/contracts/error-codes.md](../docs/contracts/error-codes.md) | 11 个错误码与使用规则 | §8.3、§7.3 |
| [../docs/contracts/report-nodes.md](../docs/contracts/report-nodes.md) | ReportTree 节点类型、引用清单与交付绑定 | §6.1、§6.2 |
| [../docs/contracts/interfaces.md](../docs/contracts/interfaces.md) | 公共调用规则与最小接口清单 | §8.1、§8.2 |

## 版本规则

- 契约数据中的 `schema_version` 是**业务协议版本**（当前 `"1.0"`），与设计文档版本（v0.2）分开；设计文档修订不自动改变业务协议版本（v0.2 附录 A 首段）。
- 协议升级保留明确版本路由；**不兼容变更提升主版本**（v0.2 §10 末段）。
- 对象新增字段需按已约定契约处理：不能一面使用 `additionalProperties: false`，一面假设任何新增字段都对旧客户端兼容（v0.2 §10 末段）。
- Schema、业务契约、解析器规范化、索引构建、提示模板和验证政策分别版本化（v0.2 §10）。

## 权威顺序

1. **结构**：`schemas/` 下的 JSON Schema 是结构校验权威。JSON 输入先做结构校验，再做关系与策略校验（v0.2 §10）。
2. **语义**：`docs/contracts/` 下的字典文档解释字段含义、写入口径与不变量，术语与 v0.2 原文一致；与设计文档冲突时以设计文档为语义权威。
3. **边界**：JSON Schema 不表达 start < end、quote 等于指定块切片、hash 计算正确、项目链一致等跨字段和外部对象约束；这些由服务检查与验证层级 V1 重新核验（v0.2 附录 A 末段、§10）。

## 本目录尚未包含的内容

完整数据库 DDL、全部接口 schema 和生产迁移脚本属于后续契约工程（v0.2 附录 B）；本轮只冻结 EvidenceAnchor 一个关键 schema。错误码的逐接口映射、ReportTree 与 ValidationRun 的完整 schema 均未定义，见各文档中的"尚未覆盖"说明。
