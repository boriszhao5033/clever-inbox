# 智件箱 · 双语安装指南

[English](./INSTALL_GUIDE.en-US.md) | [简体中文](./INSTALL_GUIDE.zh-CN.md) | [门户首页](../README.zh-CN.md) | [配置指南](./CONFIGURATION_GUIDE.zh-CN.md) | [内置使用手册](../src/docs/MANUAL.zh-CN.md) | [架构与长期维护](./ARCHITECTURE_AND_MAINTENANCE.zh-CN.md) | [AI 接口规范](./AI_INTERFACE_SPEC.md)

> 适用版本：**v1.1.0** · 安装包：**`clever-inbox-v1.1.0.xpi`**。本指南面向普通用户与 IT 管理员，逐步说明如何安装、验证权限、无损升级、迁移数据与隔离测试。

## 1. 运行环境要求

| 项目 | 要求 |
| --- | --- |
| 邮件客户端 | **Thunderbird `128.0 ESR` 或更高版本**（对应 `manifest.json` 的 `strict_min_version: "128.0"`） |
| 操作系统 | Windows、macOS、Linux 全面支持 |
| 外部依赖 | **无需**任何外部数据库、Python 环境或后端服务 |
| 网络 | 仅需能从本机直连你自选的 OpenAI 兼容大模型 API（或本机私有部署服务） |

智件箱以 Manifest V3 扩展运行，全部数据保存在本机。安装前请确认 Thunderbird 版本不低于 128.0 ESR；可在 `帮助 → 关于 Thunderbird` 中查看版本号。

## 2. `.xpi` 离线安装包分步安装

### 2.1 获取发布包

从官方网站下载页 https://clever-inbox.mymemosync.com 获取最新版，安装包直链为 https://clever-inbox.mymemosync.com/downloads/clever-inbox-v1.1.0.xpi ，也可在 GitHub Releases（https://github.com/Boriszhao5033/clever-inbox/releases）下载 `clever-inbox-v1.1.0.xpi`。如果你是开发者或需要自行构建，可在源码根目录执行：

```bash
npm run build && npm run package:xpi
```

该命令会在项目根目录生成零开发残留的 `clever-inbox-v1.1.0.xpi`。

### 2.2 在 Thunderbird 中安装

1. 打开 Thunderbird，进入 `工具 (Tools) → 附加组件和主题 (Add-ons and Themes)`。
   - 也可使用快捷键 `Ctrl+Shift+A`（Windows / Linux）或 `Cmd+Shift+A`（macOS）。
   - 也可点击右上角菜单 `≡ → 附加组件和主题`。
2. 在「附加组件和主题」页面右上角，点击**齿轮图标 ⚙️**。
3. 选择 **「从文件安装附加组件…」(Install Add-on From File…)**。
4. 在文件选择框中选中 `clever-inbox-v1.1.0.xpi`。
5. 在弹出的权限确认框中核对权限说明，点击 **「添加」(Add)**。

### 2.3 固定顶栏快捷入口

安装成功后，为了方便日常打开：

1. 在 Thunderbird 顶栏工具栏空白处右键，选择 `定制… (Customize…)`。
2. 确保 **「Clever Inbox」** 按钮显示在统一工具栏上。
3. 点击 **「Clever Inbox」** 图标，即可在独立标签页中打开智件箱完整工作台。

> 提示：首次打开时，工作台会引导你完成语言选择、AI 服务连接与同步范围设置。详细说明见[配置指南](./CONFIGURATION_GUIDE.zh-CN.md)。

## 3. 权限最小化与只读安全透明说明

智件箱只申请完成只读取信与本地工作台所必需的最小权限。以下逐项对照 `public/manifest.json`：

| 权限 | 用途 |
| --- | --- |
| `accountsRead` | **仅只读**枚举已连接的邮箱账户与文件夹结构，用于在同步弹窗中勾选邮箱。 |
| `messagesRead` | **仅只读**读取所选时间范围内的邮件信头、正文与附件元数据。 |
| `storage` | 保存扩展自身的轻量本地状态。 |
| `tabs` | 在 Thunderbird 内打开智件箱工作台标签页，以及「锁定修改」独立审核标签页。 |

此外，扩展声明了以下主机权限，用于直连你自选的大模型服务：

| `host_permissions` | 用途 |
| --- | --- |
| `https://*/*` | 允许从本机直连你自选的云端 OpenAI 兼容大模型 API（如 `https://api.deepseek.com`）。 |
| `http://localhost/*` | 允许连接本机私有部署的模型服务（如 Ollama / vLLM）。 |
| `http://127.0.0.1/*` | 同上，覆盖回环地址访问。 |

### 安全红线声明

> 智件箱**绝不申请** `messagesDelete`、`messagesMove`、`messagesUpdate`、`compose` 或 `messagesSend` 等任何写 / 删 / 发信权限。仅凭 Thunderbird WebExtension API 的权限物理层，就锁死了原邮件 100% 只读安全——即使代码出现缺陷，也无法通过扩展删除、移动或篡改你的原始邮件。

如需进一步核对，可查阅 [AI 全可达与安全边界报告](./AI_REACHABILITY_REPORT.zh-CN.md) 与 [AI 接口规范](./AI_INTERFACE_SPEC.md)。

## 4. 版本无损升级、多机迁移与隔离测试

### 4.1 原地无损覆盖升级（极其重要）

升级到新版本 `.xpi` 时：

- **请直接执行「从文件安装附加组件…」覆盖安装。**
- **切勿先点击「移除 (Remove)」再安装！**

原因：智件箱固定使用扩展标识符 `gecko.id: "clever-inbox@local.extension"`。覆盖安装时，Thunderbird 会 **100% 保留**原有的 `CleverInboxDB` IndexedDB 数据库，并在启动时平滑完成数据结构（Schema）与出厂提示词的自愈升级。

若先点击「移除」，浏览器引擎会自动清空该扩展名下的本地 IndexedDB 存储，导致历史邮件、提取结果、事件链与配置全部丢失。

> 此外，`v1.1.0` 标准版已内置自托管自动更新清单（https://clever-inbox.mymemosync.com/downloads/updates.json）。后续发布新版本后，Thunderbird 会自动检测并平滑静默升级，无需手动重新下载安装包。

### 4.2 多机备份与迁移

升级前或更换电脑时，建议先导出不含密钥的配置存档：

- 路径一：`设置 → 清洗与简报指令 → 全局配置存档`，点击 **「导出当前配置」**。
- 路径二：`数据中心 → 工作区配置备份与迁移`，点击 **「导出工作区配置 (.json)」**。

在新设备上：安装 `clever-inbox-v1.1.0.xpi` → 填入 API Key → 导入该 `.json` 存档，即可还原全部规则、三阶段指令、记忆便笺、追踪项目与锁定修改。存档文件会自动剥离所有密钥，可安全分享。

### 4.3 彻底卸载与新建隔离 Profile 测试

常规卸载：

1. 打开 `工具 → 附加组件和主题`。
2. 找到 **Clever Inbox**，点击 **「移除 (Remove)」**。
3. 如需彻底清空本地数据，可在移除后清理该扩展对应的本地存储（此操作不可逆）。

开发者 / 评测者如需零干扰隔离验证，可使用 Profile Manager 新建独立配置：

```bash
thunderbird -P
```

在 Profile Manager 中点击 **「创建配置文件」**，为其命名（如 `CleverInbox-Test`），然后在该独立 Profile 中安装 `.xpi` 进行测试。这样测试数据与你的日常邮箱配置完全隔离，互不影响。

> 各平台 `thunderbird` 可执行文件路径不同：Windows 通常为 `C:\Program Files\Mozilla Thunderbird\thunderbird.exe`，macOS 为 `/Applications/Thunderbird.app/Contents/MacOS/thunderbird`，Linux 视发行版而定。

## 5. 常见安装问题速查

| 现象 | 排查方向 |
| --- | --- |
| 无法选择 `.xpi` 文件 | 确认文件后缀确为 `.xpi`，且未被打包工具二次压缩。 |
| 安装后找不到入口 | 通过 `定制…` 将「Clever Inbox」按钮拖到工具栏。 |
| 升级后数据疑似丢失 | 检查是否误点了「移除」；若是，请改用覆盖安装并避免再次移除。 |
| 打开工作台提示未连接邮箱 | 先在 Thunderbird 中完成至少一个邮箱账户的配置，再返回智件箱同步。 |

下一步：阅读[配置指南](./CONFIGURATION_GUIDE.zh-CN.md)完成 AI 服务与同步范围设置；日常使用可随时打开[内置使用手册](../src/docs/MANUAL.zh-CN.md)。