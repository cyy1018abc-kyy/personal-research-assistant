# evidence-anchor.schema.json 边界说明

依据：v0.2 附录 A（首段与末段）、§4.1、§3.3、§10。本文件记录该 schema 的适用范围与 JSON Schema 不表达的约束，schema 本身自附录 A 原样移植，未增删字段。

## 这份 schema 是什么、不是什么

- 供服务返回与持久化记录使用的契约草案，**不是让模型自行授权或生成最终身份的输入模板**（附录 A 首段）。
- `schema_version` 是业务协议版本，与文档 v0.2 分开（附录 A 首段）。
- 相对 §4.1 字段表的十个字段，schema 额外要求 `schema_version`（与 §9.1 示例一致）；其余字段一一对应，未发现字段差异。

## JSON Schema 不表达的约束（由服务层与 V1 重新核验）

附录 A 末段：JSON Schema 不表达 start < end、quote 等于指定块切片、hash 计算正确、项目链一致等跨字段和外部对象约束，这些由服务检查与 V1 重新核验。

| 约束 | 出处 | 责任层 |
| --- | --- | --- |
| `0 ≤ span.start < span.end ≤ 块码点长度`（schema 只约束 start ≥ 0、end ≥ 1，start ≥ end 仍可能通过纯结构校验） | §4.1、§3.3 | Evidence Service 写入时校验；V1 从权威块重新计算（§10） |
| `quote` 必须等于块中该范围的文本 | §4.1 | Evidence Service；V1 再核验 |
| `quote_sha256` 按引文 UTF-8 字节计算，宿主重新计算，不信任调用方给出的值；不能在检查前自动 trim | §3.3、§4.1 | Evidence Service；V1 再核验 |
| `source_version_id`、`parse_revision_id`、`block_id` 属于同一条项目链（同一项目、获准资料集） | §4.1、§10 | 组合引用约束与服务校验；snapshot.seal 全链核对 |
| `locator` 由块解析结果导出，不由模型自由填写 | §4.1 | 块解析与 Evidence Service |
| span 按规范化文本的 Unicode 码点计数，不得用 UTF-16 code unit 长度冒充码点长度 | §3.3 | 解析与 Evidence Service；以含中文、emoji 和组合字符的契约样本验证 |

## 不在 anchor 上复制的数据

坐标、表格结构与完整 source_map 存于块数据，anchor 通过 `block_id` 访问，不在这里复制一份可能漂移的数据（附录 A 末段）。表格证据必须保留表名、行列标题、单位及相关单元位置（§3.3），这些都在块数据一侧。
