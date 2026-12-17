# 可选钩子 / Optional hooks

安装程序不会修改客户端。以下是独立示例，不是整份配置。请先备份，只合并所需项，检查路径、权限和客户端版本；不支持对应事件时仅使用普通 MCP。钩子会处理当前输入，带回的偏好可能发给模型提供方。只在可信环境启用。

Setup never edits client settings. Merge only the entries you need, review permissions, and replace placeholders with absolute paths. Hooks process current input, and recalled text can reach your model provider. If your client lacks these events, use plain MCP instead.

## Codex

在支持 `mcp_tool` 钩子的客户端中，为同一个 MCP 服务设置启动参数 `["/path/to/server.mjs", "--compact", "--codex-hook"]`。示例服务名 `agent-memory` 与 `node scripts/config.mjs` 一致。`UserPromptSubmit` 可以单独启用；其余两项按需选择。只有已确认的开发计划偏好被带回时才可能要求 `task_plan`。计划检查只检查初始清单；不保证执行质量。收尾核对最多提醒一次，不会自动批准任何建议。

Use one persistent MCP connection with the arguments above. Match `server` to the configured service name. Prompt recall can run alone. The optional pre-tool check requires an initial structured plan for recognized development work with a matching confirmed preference. Stop may request one review of a missing correction. Restart after changes; review each trust prompt individually.

```json
{
  "hooks": {
    "UserPromptSubmit": [{"hooks": [{
      "type": "mcp_tool", "server": "agent-memory", "tool": "on_prompt",
      "input": {"prompt": "${prompt}", "session_id": "${session_id}", "cwd": "${cwd}"}, "timeout": 5
    }]}],
    "PreToolUse": [{"matcher": "^(Bash|apply_patch)$", "hooks": [{
      "type": "mcp_tool", "server": "agent-memory", "tool": "check_plan",
      "input": {"session_id": "${session_id}", "cwd": "${cwd}", "turn_id": "${turn_id}"}, "timeout": 2
    }]}],
    "Stop": [{"hooks": [{
      "type": "mcp_tool", "server": "agent-memory", "tool": "finish_review",
      "input": {"session_id": "${session_id}", "cwd": "${cwd}", "turn_id": "${turn_id}", "stop_hook_active": "${stop_hook_active}"}, "timeout": 2
    }]}]
  }
}
```

## Antigravity

使用普通 `--compact` 服务，将以下示例合并到支持 `PreInvocation` 的钩子配置中。命令里的两个路径都要替换；含空格的路径请按客户端命令行规则加引号。仅处理主会话每轮首次调用，不提供 Codex 的计划拦截或收尾检查。

Use the regular compact server. In your hooks configuration, substitute both paths below and quote paths containing spaces. This command handles the first invocation of each main-conversation turn, not the Codex plan or stop checks.

```json
{
  "agent-memory": {
    "PreInvocation": [{
      "type": "command",
      "command": "/path/to/node --no-warnings /path/to/antigravity.mjs",
      "timeout": 4
    }]
  }
}
```

## 验证 / Verify

用虚构偏好测试：提出“以后周报先写结论，复盘除外”，在面板确认前用 `recall` 检查不可见，确认后在另一个客户端查询“周报结构”。新会话再提到同名主题，分别检查工具调用及面板命中记录。自动带回不代表模型一定采纳。取消接入时移除添加的钩子和 MCP 条目，不要删除数据库。

Test with a fictional preference: confirm a draft is absent from recall before approval, approve it in the panel, then query its exact name from another client. Check automatic delivery separately in a fresh session. Delivery is not proof of model compliance. To disconnect, remove only the entries you added and keep your data.
