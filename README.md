# 全站视频双语字幕 Pro · Bilingual Podcast Subtitles

> 为 **YouTube 及全站 HTML5 视频** 打造的零依赖 Chrome 扩展：原生播放器毛玻璃双语字幕 + **播客模式独立置顶悬浮字幕窗（Document PiP）** + 免 Key 免费翻译 / 大模型 API 自由切换。
>
> A zero-build, Manifest V3 Chrome extension delivering **Apple frosted-glass bilingual subtitles** natively inside YouTube & universal web video players — plus a **Podcast Mode always-on-top floating subtitle window** for listening while working in other apps.

---

## ✨ 核心特性 / Key Features

- **🎧 播客模式 · 独立置顶毛玻璃悬浮字幕窗 (`Alt + P`)**
  - 基于 Chrome `Document Picture-in-Picture` API，弹出**跨软件系统级始终置顶**的纯字幕悬浮窗；把浏览器最小化或切到 Word / Notion / VS Code / 微信办公时，字幕依然持续同步在最顶层。
  - 支持 **「播客流」**（滚动显示最近 3–4 句双语上下文，点任意一句精准回跳）与 **「极简条」** 一键切换。
  - 内置 `-5s` / `▶/⏸` / `+5s` / `A-/A+` 迷你播控，支持 **Apple 深色 / 浅色毛玻璃** 一键切换。
  - 可选开启 **「切后台 / 最小化自动弹出独立字幕窗」**，切回视频页自动收起。

- **🪟 苹果系统级毛玻璃视觉（Vibrancy）**
  - 播放器内字幕条、字幕列表与提示条均采用 `backdrop-filter: blur(22px) saturate(185%)` 高通透毛玻璃材质，支持垂直拖拽定位、实时调字号/配色/透明度与全屏自适应。

- **🌐 YouTube + 全站网页视频通吃**
  - **YouTube**：三层防失效抓取（直拉 `json3` → 遇 `PoToken` 限制无感拦截播放器 `timedtext` → 直播流 DOM 回退），全面适配常规/影院/全屏/Shorts 与 SPA 切集。
  - **全站 HTML5 视频**：支持 B站（BCC JSON）、Coursera、Udemy、TED、Vimeo、Netflix/TTML、WebVTT/SRT 与通用 `<track>` 播放器，非视频页面零打扰。

- **🧠 智能整句合并 + 多翻译引擎自由切换**
  - 自动将碎片化的逐词滚动字幕合并为完整自然句并平滑时间轴，彻底消除闪烁与断句错乱。
  - **免 Key 开箱即用**：默认 Google 免费翻译 + 微软 Edge 免费翻译自动降级与二分对齐防错位。
  - **大模型 API 意译**：支持 **Google Gemini 原生 API**（内置「一键拉取可用模型」与 503/429 自动重试）以及 **DeepSeek / OpenAI / 硅基流动 / OpenRouter / 本地 Ollama**，带视频标题与前文上下文翻译。
  - 本地 IndexedDB 持久缓存，回看或拖拽进度条 0ms 瞬时加载，不重复消耗额度。

- **📝 实用观影工具**
  - 侧边双语字幕列表（关键词搜索、点击跳转、切换源轨道、一键导出双语 `.srt`）、鼠标悬停字幕自动暂停查词。

---

## 🚀 10 秒安装 / Quick Install

### 桌面端（Chrome / Edge / Arc / Brave）
1. 前往本仓库右侧 **Releases** 下载最新的 `bilingual-podcast-subtitles-v1.1.1.zip` 并解压（或直接 `git clone` 本仓库）。
2. 在浏览器地址栏输入 `chrome://extensions/` 并回车。
3. 打开右上角 **开发者模式（Developer mode）**。
4. 点击左上角 **加载已解压的扩展程序（Load unpacked）**，选择解压后的文件夹即可。
5. 打开任意 YouTube 或带字幕视频网页，字幕将自动以双语显示！

### 📱 iPhone / iPad Safari（油猴脚本版，免费无过期）
1. 在 App Store 下载免费开源的 Safari 扩展 **[Userscripts](https://apps.apple.com/app/userscripts/id1463298887)**（或 **Stay**）。
2. 在 iPhone「设置 → Safari 浏览器 → 扩展」中开启 **Userscripts** 并允许访问所有网站。
3. 在 iPhone 上下载或导入脚本链接：  
   `https://raw.githubusercontent.com/Tandou-d/bilingual-podcast-subtitles/main/mobile/bilingual-podcast-subtitles.user.js`
4. 用 **Safari** 打开 `https://m.youtube.com` 播放视频：
   - 竖屏默认在**视频下方**显示 Apple 毛玻璃播客双语栏（不遮挡视频画面），支持 `-5s` 快退、展开历史句点击回跳；
   - 可一键切换 **画内悬浮 / 画下播客栏**、**深色 / 浅色毛玻璃**，并支持在底部设置面板里配置 Gemini / DeepSeek API Key！

---

## ⌨️ 快捷键 / Shortcuts

| 快捷键 | 功能 |
|---|---|
| `Alt + B` | 开关双语字幕 |
| `Alt + P` | 开启 / 关闭 **系统级始终置顶** 的播客字幕悬浮窗 |
| 拖拽字幕条 | 上下自由调整播放器内字幕位置 |

---

## 🔒 隐私说明 / Privacy

- 纯本地浏览器扩展，无任何遥测、统计或中转服务器。
- 所有自定义大模型 API Key 仅保存在用户本机浏览器的 `chrome.storage.local` 中，仅在翻译时直接发往用户所选的翻译服务接口。

---

## 🛠️ 开发与测试 / Development

本项目采用纯原生 ES / JS（Manifest V3，零构建依赖），可直接修改后在 `chrome://extensions/` 点击刷新生效。

运行自动化单元测试（需 Node.js 18+）：

```bash
node tests/run-tests.mjs
```

---

## 📄 License

[MIT](./LICENSE)
