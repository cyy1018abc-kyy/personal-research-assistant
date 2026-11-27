# 报告节点与引用清单契约（P0 契约冻结）

来源：docs/design/research-assistant-architecture-v0.2.md（下称 v0.2）§6.1、§6.2、§6.3、§6.4，辅以 §1 设计决定 D05–D07。

**当前状态：契约冻结文档。** 本文只冻结 ReportTree 节点类型、生成与渲染规则、引用清单与交付绑定字段；ReportTree 与 CitationManifest 的完整 JSON Schema、渲染器与验证服务尚未实现。

## 1. ReportTree：先结构化，再渲染（§6.1）

Writer 输入是 sealed 快照和报告结构要求；输出 ReportTree，不直接交付任意 Markdown（D05）。首版支持受约束的 Markdown 输出和引用侧栏；后续 PDF、DOCX 从相同 ReportTree 渲染，并重新核对导出引用。

### 1.1 节点类型表（v0.2 §6.1 原文）

| 节点类型 | 必需关联 | 示例 |
| --- | --- | --- |
| fact | 精确 claim_revision_id，所用 evidence_link_revision_ids | 一条资料事实 |
| inference | 推断结论修订与前提依赖 | 对路线适用性的推断 |
| recommendation | 推荐结论修订与目标/权衡 | 后续建议 |
| conflict | 相互冲突的结论与证据 | 两份资料的适用范围差异 |
| gap | question_id 与缺口原因 | 未取得离线部署证据 |
| heading / connective | 结构元数据 | 标题和过渡语，不承载未经登记的事实 |
| table | 行列定义与有类型的单元 | 每个事实单元关联结论修订 |

### 1.2 事实措辞与渲染规则（§6.1 原文语义）

| 规则 | 内容 |
| --- | --- |
| 事实节点措辞来源 | fact 节点的核心措辞取自登记的结论修订 |
| Writer 改写限制 | Writer 想改写其含义或适用范围时，先提出新的 ClaimRevision 并重新复核；不能在节点里直接改写 |
| Renderer 限制 | Renderer 可以调整样式和编号，不能扩充事实表述 |
| 结构元数据扫描 | 结构元数据也可能夹带事实：检查器需扫描标题、摘要、表注和过渡句；发现新的数字、比较或事实性主张时进入补登记或复核（A16）。这类语义扫描仍不保证发现一切遗漏 |
| 自由编辑后果 | 任意自由编辑后的文档进入 unvalidated 状态，不能保留旧"已检查"标记（A15 相关） |
| 渲染一致性 | PDF、DOCX 等产物从相同 ReportTree 渲染，并重新核对导出引用（V4） |

### 1.3 结构树示例（v0.2 §9.2 原样，非完整交付包）

ReportTree 的 fact 节点引用登记措辞，Renderer 按结论修订取文本。此示例省略正文、完整引用清单与系统生成的 hash。

```json
{
  "schema_version": "1.0",
  "snapshot_id": "snap_demo_01",
  "nodes": [
    {"node_id": "n1", "type": "heading", "text": "本地处理能力"},
    {
      "node_id": "n2",
      "type": "fact",
      "claim_revision_id": "cr_demo_01",
      "evidence_link_revision_ids": ["elr_demo_01"]
    },
    {
      "node_id": "n3",
      "type": "gap",
      "question_id": "q_full_offline",
      "reason": "尚无覆盖重排、遥测及全部外部调用的证据。"
    }
  ]
}
```

## 2. CitationManifest：引用清单（§6.2）

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| 局部引用编号 | 报告内引用编号 | 系统生成；编号属于报告修订，不作为全局身份 |
| claim_revision | 引用编号对应的结论修订 | 系统生成映射 |
| EvidenceLinkRevision | 支持该事实的证据关系修订 | 系统生成映射 |
| EvidenceAnchor | 精确原文锚点 | 系统生成映射 |
| 资料版本 | SourceVersion | 系统生成映射 |
| 展示位置 | 引用在产物中的位置 | 系统生成映射 |

CitationManifest 由系统生成（§6.2）。V1 检查"产物与清单对应"（§6.3）。展示原文时，优先打开保存的资料版本；"查看当前网站"是独立入口并注明可能变化；原文不可访问时显示撤回或删除状态，不静默跳转到另一版内容（§6.2、D09）。

## 3. ReportRevision 交付绑定字段（§6.2）

ReportRevision 固定以下字段，验证记录必须绑定这些精确输入（D06）：

| 字段 | 含义 |
| --- | --- |
| snapshot_id | 绑定的 sealed 研究快照 |
| tree_hash | 结构树 hash |
| citation_manifest_hash | 引用清单 hash |
| artifact_hash | 渲染产物 hash |
| validation_policy_id | 验证政策 |
| validation_run_id | 验证运行记录 |

## 4. 与验证层级和交付状态的关系

| 层级（§6.3） | 与报告相关的检查 | 失败处理 |
| --- | --- | --- |
| V0 身份与结构 | 对象存在、项目一致、修订一致、结构合法、授权有效 | 硬阻断交付 |
| V1 引用完整性 | 锚点范围、原文匹配、hash、页码映射、产物与清单对应 | 硬阻断含错误引用的产物 |
| V2 语义与范围 | 证据是否支持措辞，数字单位和条件一致，冲突是否呈现 | 修订、补证或显式缺口；关键事实不能绕过 |
| V3 研究覆盖 | 子问题、时间范围、来源独立性、反方与限制条件 | 区分完整交付与阶段交付 |
| V4 产物 | 文件存在、hash、引用锚点可用、渲染结构完整 | 硬阻断损坏产物 |

同一报告分别存 delivery_status（draft、delivered_complete、delivered_partial、blocked）与 review_level（model_assisted、human_reviewed_scoped）（§6.4、D07）。没有单一的"绝对可信"开关；reviewed 政策下也不能宣称全文都已人工审阅。

## 5. 尚未覆盖

ReportTree 与 CitationManifest 的完整 JSON Schema、节点字段的逐项定义（如 table 单元的类型系统）、报告模板（report_template_id）的格式未在本轮冻结，属于后续契约工程（v0.2 附录 B）。
