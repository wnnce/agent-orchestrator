# 使用与开发指南（`guides/`）

本目录提供部署、配置、编写托管项目和运维排障的操作说明。

- **范围**：前置条件、操作步骤、验证方式与常见问题处理。
- **不在此重复**：内部原理见 [`architecture/`](../architecture/README.md)，完整字段与接口定义见 [`references/`](../README.md#参考文档)。
- **模板**：[`templates/guide.md`](../templates/guide.md)。

## 指南列表

| 文档 | 适用对象 | 说明 |
| --- | --- | --- |
| [快速开始](getting-started.md) | 新用户 / 开发者 | 本地运行、Docker 部署、数据库初始化与首次验证 |
| [编写托管项目](authoring-projects.md) | 项目作者 | 创建 `projects/<id>/`（`project.yaml`、脚本、任务、流水线、工具、Hook、Listener、Extension、Skills） |
| [运维、升级与排障](operations.md) | 运维 / 自托管维护者 | 平滑停服升级、数据库迁移、热重载、日志与 OpenTelemetry 排查 |
| [运行时与项目配置](../references/runtime-setup.md) | 部署者 / 项目作者 | Codex / Claude Code / Pi / ACP 原生配置与凭据说明 |

返回 [文档首页](../README.md)。
