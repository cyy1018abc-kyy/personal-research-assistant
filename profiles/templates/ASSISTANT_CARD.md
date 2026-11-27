# 助理卡片模板

生成配置 JSON 之前，先按本模板向用户展示一张可读、可修改的助理卡片（架构设计 v0.3 §3.4）。`<尖括号>` 为占位符，逐项替换后交付；用户可直接用一句话修改，处理方式见 [配置修订规则](../../docs/profile-revision-rules.md)。

## 模板

```text
名称：<助理名称>
主要任务：<与 primary_workflow 一致的任务描述>
资料：<source_types 对应的描述>
输出：<语言、详略与顺序，与 preferences 一致>
交互：<与 preferences.clarification 一致的追问方式>
当前状态：<状态词汇，见 onboarding/completion-states.md>
```

示例（与 `profiles/example.json` 对应，沿用设计文档 §3.4）：

```text
名称：我的技术研究助理
主要任务：比较开源技术方案、阅读资料、整理证据
资料：公开网页与用户主动提供的文档
输出：中文，先给结论，再给对比表和来源
交互：信息不足且影响方向时再追问
当前状态：专属配置草案；尚未连接本地资料库
```

## 填写要求

| 条目 | 对应配置字段 | 要求 |
| --- | --- | --- |
| 名称 | `display_name` | 非空；用户可随时修改，不必一次定稿 |
| 主要任务 | `primary_workflow`、`enabled_workflows` | 只描述资料阅读、技术比较、专题研究三类工作；不编造未声明的能力 |
| 资料 | `source_preferences.source_types` | 只写类型意图；提到本地资料库时必须注明"尚未连接" |
| 输出 | `preferences.language`、`output_format`、`detail_level`、`answer_order` | 措辞与配置字段一致，不承诺配置之外的行为 |
| 交互 | `preferences.clarification` | 说明何时追问 |
| 当前状态 | 见 `onboarding/completion-states.md` | 使用 `profile_draft`、`profile_ready`、`conversation_trial_passed`、`needs_runtime_binding` 等状态词；不写"已部署""已连接" |

## 修改处理

- 低影响偏好修改（如"报告再简短些""换成先列证据"）：直接生成新版本配置与卡片。
- 新的资料访问、数据外发或执行能力：记录意图，说明需目标宿主按用户授权处理，不写成已生效。
- 用户要求关闭引用、推断区分或证据缺口：解释研究内核约束并保留，不修改这三项。
