# ChatGPT 订阅额度扩展

适用于 Windows 本地单用户 SillyTavern **1.19.1**。在 **扩展程序 → ChatGPT 订阅额度** 管理 ChatGPT 账户、授权和用量。在 **API 连接 → 聊天补全 → ChatGPT Plan Usage** 选择模型后，用酒馆原来的输入框聊天。

`chatgpt-plan-usage` 是一个标准 SillyTavern 前端扩展目录。酒馆和酒馆助手都通过 `manifest.json` 识别它。在 **扩展程序 → 管理扩展程序** 可以启用、禁用或移除前端。禁用会收起界面和订阅来源，保留账户注册与加密凭据。登录、刷新凭据和生成请求由本地 `plugins/chatgpt-plan` 后端完成。SillyTavern 1.19.1 的前端需要随包提供的连接桥，下一代官方自定义来源接口从 1.20.0 起可用。[SillyTavern 扩展文档](https://docs.sillytavern.app/for-contributors/writing-extensions/) · [酒馆助手扩展接口](https://n0vi028.github.io/JS-Slash-Runner-Doc/guide/功能详情/安装酒馆扩展.html) · [来源集成文档](https://docs.sillytavern.app/for-contributors/provider-integrations/)

## 安装或从旧版本迁移

需要可正常运行的 SillyTavern 1.19.1、Windows、Node.js 22.12 及以上版本和 Git。解压缩后在 PowerShell 运行以下命令，替换为实际安装路径。

```powershell
.\Install.ps1 -SillyTavernPath 'C:\路径\SillyTavern'
```

- 已装旧版 SIWC 插件时，脚本保留该后端和当前凭据，在当前用户的扩展目录安装界面。安装完成后刷新浏览器即可。
- 首次安装时，脚本按固定提交获取官方 DevKit 并编译。本地 `config.yaml` 需启用 `enableServerPlugins: true`，然后启动或重启酒馆。
- 脚本会备份修改前的源码，使用 SHA-256 检查安装前后的聊天文件。默认备份路径为酒馆根目录的 `backups/chatgpt-plan-ui-*`。

## 使用

1. 通过本地地址打开酒馆，在 **扩展程序** 中展开 **ChatGPT 订阅额度**，点击 **Continue with ChatGPT**，在系统浏览器完成授权。
2. 回到酒馆，点击 **切换到 ChatGPT 连接**，从账户支持的模型中选择一个并发消息。符合资格的 ChatGPT Plus 或 Pro 账户可使用订阅额度或适用的点数。账户资格、额度和支持模型由 OpenAI 服务决定。
3. 需要退出或更改授权时，回到此扩展。在 ChatGPT 中可以通过 **设置 → 安全与登录 → 登录连接 → Sign in with ChatGPT** 移除对此应用的授权。[OpenAI 帮助中心](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites)

## 更新与维护

本包针对 SillyTavern 1.19.1（`82b64a4`）和 SIWC DevKit（`0a36fef`）。扩展文件集中在 `chatgpt-plan-usage`，适配仅涉及 `public/script.js` 和 `public/scripts/openai.js`。更新酒馆到其它版本前，在酒馆根目录用 `git apply --reverse --check` 检查 `bridge-1.19.1.patch` 能否回退，再用 `git apply --reverse` 回退。之后按新版本的接口重新验证适配。

OpenAI SDK 和登录图标从官方 DevKit 在本地安装，保留上游许可证和第三方声明。本地集成面向非商业用途。[SIWC 服务条款](https://openai.com/policies/sign-in-with-chatgpt-terms/) · [DevKit 许可证](https://github.com/openai/sign-in-with-chatgpt-devkit/blob/0a36fefeb913055c8c7a1a29b63d82b96b2e841a/LICENSE) · [OpenAI 品牌指南](https://openai.com/brand/)
