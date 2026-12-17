# AgentMemory

**多 Agent 共用本地偏好 · v0.1.0-beta.2** | [English](README.md)

例如，在一个 Agent 里提议“汇报先说结论，复盘除外”，在中文面板确认后，另一个 Agent 就可以查到这条偏好。只共享你选择的内容，不扫描旧聊天。项目笔记与通用偏好分开。

## 从 beta.1 升级

先退出所有连接该目录的客户端、面板及后台进程，备份整个旧目录。将新版解压到新目录，完成基础安装后，将旧版的 `data/` 完整复制到新版目录（不要覆盖已有库）。如需模型，复制旧 `models/` 后按下文重新安装可选引擎。用新版面板核对数据，再把各端指向新目录并重启。不要让新旧服务同时操作一个库。回退时使用旧版及其原始备份。

本版将自动提议统一改为**待确认**，不追溯改变旧记录。面板增加更正对比、疑似冲突、当前版本命中统计及 90 天未命中提醒。统计不保存查询原文。

## 首次运行

Windows x64，安装 Node.js 24.2 或更高版本及 npm。解压到独立目录，在终端运行 `setup.cmd`，或按顺序执行：

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run preview
```

打开 `http://127.0.0.1:17864` 试用虚构数据，Ctrl+C 停止。`npm run panel` 在 17863 端口管理此安装目录的真实共享库。基础版支持关键词、读写、待审和管理，不需要模型或额外 API 密钥。其他系统未经实测。

## 按需增加功能

先关闭服务，再选择一条安装命令。安装只替换 `engine` 下的依赖，模型按 SHA-256 校验，重启后生效。

| 命令 | 功能 | 验证 |
| --- | --- | --- |
| `npm run setup:semantic` | CPU 中文语义检索，约 95 MB 权重 | `npm run test:semantic` |
| `npm run setup:full` | 上述功能加 Qwen 4B，权重合计约 2.6 GB，Windows x64、Vulkan 显卡 | `npm run test:full` |

依赖另占空间。模型来源及离线文件名见 [第三方说明](THIRD_PARTY.md)。下载失败时重试；已存在但校验不符的文件需要先移出。大批量首次建索引可能很慢。测试使用 `demo/`、`audit-run/` 或内存，按顺序运行，不要用测试目录存个人数据。

## 客户端配置

执行 `node scripts/config.mjs` 生成当前电脑的 stdio 参数，只打印，不改配置。支持 MCP 的客户端可单独添加输出里的服务，不要覆盖整份配置。要共享同一个库，各端必须指向同一个安装目录。不要向外发布这段个人路径。连接不代表客户端每轮都会自动调用。

精简模式调用 `memory`：

```json
{"action":"suggest_memory","name":"汇报格式","value":"汇报先说结论，复盘除外"}
```

面板确认后，用 `{"action":"recall","query":"汇报格式"}` 查询。默认 3 条，`limit` 可设 1 至 20，`next` 作为下次 `offset`，`detail:true` 查元数据。仅明确授权时用 `remember` 直接共享。更正需提交原值 `previous`；`forget` 按名称及原值删除，过期项在面板处理。`memory_status` 查询后台任务。

精简工具有写入和删除能力，不要整项自动授权。需区分读写权限时去掉 `--compact`，改用五个独立工具。仅在项目专属配置中把该项目根目录绝对路径作为末尾参数，启用只读 `project_memory`；不要绑定到全局配置。

`remember`、`suggest_memory` 和面板每次最多提交 10000 个 Unicode 码点（去除首尾空白），超过 1000 自动按顺序分段，优先在句末分隔。请用单行偏好摘要；隐私、拒记和项目限制仍生效。检索可覆盖各段，整条只占一个名额；`detail:true` 另返回长记忆的 `parts`。改删时 `previous` 仍须传完整 `value`。自动提醒会带回整条，长记忆会增加上下文开销。

## 自动化与边界

- 可选 `auto.mjs` 从标准输入读取 `UserPromptSubmit` 事件，字段为 `hook_event_name`、`prompt`、`session_id` 和 `cwd`，输出钩子 JSON。相同目录及会话下普通提醒去重 30 分钟。默认不安装钩子。参见[可选接入示例](HOOKS.md)。
- 快速规则、Agent 和可选 4B 的建议须在面板确认；`remember` 仍会直接写入。复杂纠正请核对完整旧值和所有例外。完整引擎可在空闲时分类，需 `nvidia-smi`；`AGENT_MEMORY_ORGANIZE=0` 禁用整理，`AGENT_MEMORY_RULES_ONLY=1` 禁用语义检索。`AGENT_MEMORY_EXTRACTOR=local` 可选本地短句提炼，不能代替人工审核。
- `data/preferences.sqlite` 是本地明文库。接入者均可读写；面板仅监听本机，无登录。不要对外开放端口。关键词过滤不能代替人工判断，勿存隐私、凭据、聊天原文或项目资料。客户端可能把召回内容发送给模型提供方，删除偏好不会清除聊天历史。

当前为公开测试版，原创代码的开源许可证尚未选定。第三方内容遵循各自许可。
