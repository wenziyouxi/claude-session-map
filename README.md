# Claude 对话地图

> 看看你的电脑上，哪些文件夹出现过 Claude Code 对话。

**简体中文** · [English](README.en.md)

Claude Code 把会话转录集中保存在 `~/.claude/projects/`，文件名是编码后的路径。日子久了，你很难回答：**这个项目上次聊到哪了？那个改过名的文件夹还有没有历史对话？哪些目录其实早就删了？**

这个本地小工具把转录映射回真实文件夹，并用一个仪表盘展示出来。

![Claude 对话地图](docs/screenshot-project.png)

## 功能

- **文件夹地图**：按盘符 / 目录层级展示所有出现过对话的目录，标注会话数、最近活跃度、目录是否存在
- **会话列表**：每个目录下的会话、预览、消息数、token 用量、文件大小、模型、git 分支
- **完整对话**：user / assistant 消息、工具调用、时间、模型；自动过滤系统通知和工具结果噪音
- **全局搜索**：扫描所有会话正文（含工具结果），结果标注来源，按消息优先排序
- **一键恢复**：复制 `cmd` 或 `PowerShell` 的 `claude --resume` 命令
- **改名重关联**：文件夹改名/移动后，把历史路径映射到新路径；支持父目录前缀和解除关联
- **筛选**：隐藏系统目录、只看目录已丢失的项目、显示无会话项目
- **本地优先**：只读转录；服务只监听 `127.0.0.1`；无遥测、无外部请求

## 环境要求

- Node.js **22+**
- Claude Code 使用过默认数据目录（`~/.claude/projects`）
- Windows / macOS / Linux 均可运行；桌面快捷方式生成目前仅支持 Windows

## 快速开始

```bash
git clone https://github.com/wenziyouxi/claude-session-map.git
cd claude-session-map

# 让终端可以直接用 session-map（无需 npm install，零依赖）
npm link

session-map
```

浏览器会自动打开 `http://127.0.0.1:8788`。

不想 `npm link` 也可以直接运行：

```bash
node bin/session-map.mjs
```

### Windows 桌面快捷方式

```bash
npm run shortcut
```

会在桌面创建 **Claude 对话地图** 快捷方式，双击静默启动服务并打开浏览器。首次运行会生成 `icon.ico` 和 `launcher.vbs`。

### 命令行参数

```bash
session-map                # 默认 8788；被占用时自动顺延
session-map --port 9000    # 指定端口
session-map --no-open      # 只起服务，不开浏览器
session-map --refresh      # 忽略文件缓存，重新解析所有转录
```

## 数据从哪来

```
~/.claude/projects/<编码后的路径>/<session-id>.jsonl
~/.claude.json  →  projects
```

- 目录名编码是有损的（中文会变成 `-`），所以真实路径优先读取每条消息里的 `cwd`
- 一个会话可能跨多个 `cwd`，默认归属到**出现次数最多**的那个目录；界面会标注“多目录”
- `subagents/` 下的子代理转录不会计入会话列表，避免重复统计和无效的 resume
- 扫描结果缓存在 `~/.claude-session-map/cache.json`，按文件 mtime + size 失效
- 改名映射保存在 `~/.claude-session-map/aliases.json`

## 文件夹改名 / 移动后

对话转录里的 `cwd` 是**历史路径**，在资源管理器里改名不会改写已有转录。所以改名后：

1. 旧路径会显示为「目录已不存在」
2. 点 **「重新关联…」**，输入新路径
3. 历史会话会按新路径聚合显示；父目录的映射会自动应用到子目录
4. 需要撤销时点 **「解除关联」**

> `claude --resume` 是否能从新路径恢复旧会话，取决于 Claude Code 自己的项目索引；较早的会话可能仍需要原路径才能恢复。

## 搜索的范围

- 扫描所有直接会话文件（不包含 `subagents/`）
- 同时搜索消息正文和工具结果；结果标注「工具结果」
- 单个会话最多贡献 5 条结果，避免一个超大会话刷屏
- 默认最多返回 200 条，20 秒预算；界面会显示实际扫描了多少文件

## 隐私与安全

- **只读**：不会修改、移动或删除任何转录文件
- **本地**：只监听 `127.0.0.1`，不向任何服务器发送数据
- 校验 `Host` 头，写操作要求自定义请求头，避免被其他网页跨站调用
- 页面设置 CSP、`X-Frame-Options: DENY`、`nosniff`
- 转录路径做目录逃逸校验；打开文件夹只接受扫描结果里出现过的路径
- 搜索结果和对话内容全部做 HTML 转义

## 已知限制

- Claude Code 的 JSONL 是内部格式，未来版本可能变化；解析失败的行会被跳过并在界面上提示
- 子代理转录目前不单独展示（有意排除，避免会话数重复）
- 跨多个目录的会话只归属到一个目录
- `resume` 命令按 shell 生成：Windows 提供 `cmd` 与 `PowerShell`，其他系统提供 shell 版本
- 桌面快捷方式脚本仅支持 Windows；macOS/Linux 直接使用终端命令

## 开发

```bash
npm test        # node:test，无需安装依赖
```

目录结构：

```
bin/session-map.mjs   命令行入口
src/scan.mjs          扫描、解析、缓存、别名、搜索
src/server.mjs        本地 HTTP 服务与 API
public/               原生前端
scripts/              图标与 Windows 快捷方式
test/                 node:test 测试
```

欢迎提 Issue / PR。改动扫描或数据口径时，请先补测试。

### 发布到 GitHub

```bash
git init
git add .
git commit -m "Initial commit"
gh repo create claude-session-map --public --source=. --remote=origin --push
```

`package.json` 里的 repository 地址目前指向 `wenziyouxi/claude-session-map`；如果仓库名或账号不同，记得一起改掉。

## License

[MIT](LICENSE)
