# ChatGPT 订阅额度扩展

适用于 Windows 本地单用户 SillyTavern **1.19.1**。在 **扩展程序 → ChatGPT 订阅额度** 管理 ChatGPT 账户、授权和用量。在 **API 连接 → 聊天补全 → ChatGPT Plan Usage** 选择模型后，用酒馆原来的输入框聊天。

酒馆和酒馆助手从仓库根目录读取 `manifest.json`。在 **扩展程序 → 管理扩展程序** 可以启用、禁用或移除前端。登录、凭据刷新和生成由本地 `plugins/chatgpt-plan` 后端执行，SillyTavern 1.19.1 通过随包提供的连接桥接入原生聊天框。[SillyTavern 扩展文档](https://docs.sillytavern.app/for-contributors/writing-extensions/) · [酒馆助手扩展接口](https://n0vi028.github.io/JS-Slash-Runner-Doc/guide/功能详情/安装酒馆扩展.html)

## 安装

需要可正常运行的 SillyTavern 1.19.1、Windows、Node.js 22.12 及以上版本和 Git。

1. 在 **扩展程序 → 安装扩展程序** 中填入本仓库地址 `https://github.com/anger4815/sillytavern-chatgpt-plan`，选择安装给当前用户。该操作安装前端。
2. 退出酒馆，在酒馆根目录打开 PowerShell，运行本地安装脚本。脚本会复用已安装的前端，并安装本地后端和 1.19.1 连接桥。

   ```powershell
   .\data\default-user\extensions\sillytavern-chatgpt-plan\Install.ps1 -SillyTavernPath .
   ```

3. 在酒馆的 `config.yaml` 中设为 `enableServerPlugins: true`，再启动酒馆。

也可以下载或克隆本仓库，在源码目录运行 `.\Install.ps1 -SillyTavernPath 'C:\路径\SillyTavern'`，一次安装前端和后端。脚本会备份要修改的源码，并用 SHA-256 核对聊天文件。

## 使用

1. 通过本地地址打开酒馆，在 **扩展程序** 中展开 **ChatGPT 订阅额度**，点击 **Continue with ChatGPT**，在系统浏览器完成授权。
2. 回到酒馆，点击 **切换到 ChatGPT 连接**，从账户支持的模型中选择一个并发消息。符合资格的 ChatGPT Plus 或 Pro 账户可使用订阅额度或适用的点数。账户资格、额度和支持模型由 OpenAI 服务决定。
3. 需要退出或更改授权时，回到此扩展。在 ChatGPT 中可以通过 **设置 → 安全与登录 → 登录连接 → Sign in with ChatGPT** 移除对此应用的授权。[OpenAI 帮助中心](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites)

## 更新与维护

本包针对 SillyTavern 1.19.1（`82b64a4`）和 SIWC DevKit（`0a36fef`）。扩展文件集中在 `chatgpt-plan-usage`，适配仅涉及 `public/script.js` 和 `public/scripts/openai.js`。更新酒馆到其它版本前，在酒馆根目录用 `git apply --reverse --check` 检查 `bridge-1.19.1.patch` 能否回退，再用 `git apply --reverse` 回退。之后按新版本的接口重新验证适配。

OpenAI SDK 和登录图标从官方 DevKit 在本地安装，保留上游许可证和第三方声明。本地集成面向非商业用途。[SIWC 服务条款](https://openai.com/policies/sign-in-with-chatgpt-terms/) · [DevKit 许可证](https://github.com/openai/sign-in-with-chatgpt-devkit/blob/0a36fefeb913055c8c7a1a29b63d82b96b2e841a/LICENSE) · [OpenAI 品牌指南](https://openai.com/brand/)
