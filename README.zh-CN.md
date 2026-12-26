<p align="right"><a href="README.md">English</a> · <b>简体中文</b> · <a href="README.ja.md">日本語</a></p>

<img src="docs/cover.png" width="100%" alt="Encore 封面：歌手跨过一句划掉的歌词，踩到下一句上，台下是举着手的观众。">

# Encore · 现场歌词

<p><img alt="Chrome extension" src="https://img.shields.io/badge/Chrome-extension-3fd6c6?logo=googlechrome&logoColor=white"> <img alt="Live mode: Apple Silicon Mac" src="https://img.shields.io/badge/%E7%8E%B0%E5%9C%BA%E7%89%88-Apple%20Silicon%20Mac-555?logo=apple"> <img alt="MIT" src="https://img.shields.io/badge/license-MIT-555"></p>

在 YouTube 和 B 站上给**现场版**显示自动对时的双语歌词：整场演唱会、音乐节、串烧、翻唱都行。Encore 听实际唱了什么，再把录音室歌词逐句对上去，所以乐队唱慢了、跳了一段、几首连着唱，歌词也不会跑偏。

**两种用法。** 只装扩展：官方 MV 和录音室版，任何电脑的 Chrome 都行。加装本机服务：现场版、整场演唱会、翻译和假名，需要 Apple Silicon 的 Mac。

https://github.com/user-attachments/assets/29f2fac5-c52b-4000-9b77-1ecfea0ddb61

<sub>演示：韩语、日语（带假名）、英语、中文四段现场，各配翻译（中文那段译成英文）；最后是弹窗：在视频缩影上拖动歌词，页面上的歌词跟着挪。视频出处见文末。</sub>

## 能做什么

- **对现场，不只对录音室版。** 按这一场的实际演唱逐句对齐，变速、加长前奏、跳段都不影响。
- **整场演唱会。** 从章节、简介里的曲目表、评论区网友贴的曲目表认歌，也可以（可选）让语言模型读转写来认。歌与歌之间自动切换。
- **双语。** 原文下面是翻译（默认简体中文），日文汉字上标假名。
- **第二次秒开。** 结果永久缓存。别人重传的同一场演出，靠音频指纹认出来，直接套用。
- **播放列表后台处理。** 整个列表交给后台慢慢对好；你点开的视频永远插队。

## 需要

只装扩展的话，有 Chrome 就行。本机服务需要：

- **Apple Silicon** 的 Mac（M1 及以后）。听写在本机用 [mlx-whisper](https://github.com/ml-explore/mlx-examples/tree/main/whisper) 跑。Intel Mac、Windows、Linux 暂不支持。
- Google Chrome（或能加载已解压扩展的 Chromium 浏览器）
- [Homebrew](https://brew.sh)：安装脚本用它补装缺的 `uv`、`yt-dlp`、`ffmpeg`、`node`
- 约 3 GB 硬盘空间（Python 环境和 Whisper 模型）

## 安装

**先不装服务试试。** 点绿色的 **Code** → **Download ZIP**，解压后只加载 `extension` 文件夹（下面第 1、2 步，跳过 `./install.sh`）。官方 MV 和录音室版点一下票根，一秒内就有 LRCLIB 的同步歌词。现场版、翻译和假名要装本机服务，弹窗里会给你安装命令。

```bash
git clone https://github.com/Rexxall/encore-lyrics.git
cd encore-lyrics
./install.sh
```

安装脚本会检查是不是 Apple Silicon、装好上面的工具和 Python 环境、把本机服务设成登录自启（`127.0.0.1:8796`，LaunchAgent 名 `local.encore-lyrics`），最后打开 `chrome://extensions`。在那里：

1. 打开右上角的**开发者模式**。
2. 点**加载已解压的扩展程序**，选 `extension` 文件夹。路径已经复制好了：在选文件窗口按 <kbd>⌘</kbd><kbd>⇧</kbd><kbd>G</kbd> 粘贴即可。

装好后，本机服务会在后台下载一次 Whisper 模型（约 1.6 GB），网速 2 MB/s 时约 15 分钟。下完之前打开的视频会等它，画面上显示下到哪了。

```bash
./install.sh --restart   # 改完配置后重启服务
./install.sh --remove    # 停掉服务、去掉登录自启
```

## 翻译（可选）

不配模型时，只显示原文，认歌只靠标题、章节和简介。配了模型才有翻译，没有曲目表的演唱会也才能认歌。

- **本机 [Ollama](https://ollama.com)：** Ollama 开着、下载过一个对话模型（比如 `ollama pull qwen2.5:7b`），Encore 会自动用它，什么都不出本机，也不用设置。
- **在弹窗里设置：** 打开工具栏弹窗最下面的**翻译**，选 Gemini、OpenAI 兼容接口或本机 Ollama 模型，需要的话粘贴 key，选翻译成哪种语言，点**保存**。立即生效，之后对时的视频都用新设置。

弹窗改的是 `~/.config/encore-lyrics/config.env`。也可以直接编辑这个文件，再跑 `./install.sh --restart`：

| 后端 | 设置 |
|---|---|
| Google Gemini API | `GEMINI_API_KEY=...` |
| OpenAI 或任何兼容接口 | `ENCORE_OPENAI_BASE_URL=https://api.openai.com/v1`、`ENCORE_OPENAI_API_KEY=...`、`ENCORE_OPENAI_MODEL=gpt-4o-mini` |
| 本机 [Ollama](https://ollama.com)（什么都不出本机） | `ENCORE_OPENAI_BASE_URL=http://127.0.0.1:11434/v1`、`ENCORE_OPENAI_MODEL=qwen2.5:7b` |
| 关闭 | `ENCORE_LLM=off` |

`ENCORE_TARGET` 设翻译目标语言（默认 `zh-Hans`）。配置文件放在仓库外，权限是 `600`；key 只存在这个文件里，弹窗只看得到最后四位。

## 歌词来源

- **[LRCLIB](https://lrclib.net)**（默认）：社区共建的免费、开放的同步歌词库。Encore 只在运行时用歌手和歌名去查；仓库和扩展里不带任何歌词。感谢 LRCLIB 的维护者和贡献者。
- **视频自带字幕**（始终开启）：先用上传者字幕和 YouTube 自动字幕判断唱了什么，没有才在本机听写。上传者传了中文字幕时，直接用作翻译。
- **QQ 音乐**和**网易云音乐**（默认关闭）：中日韩歌曲覆盖更广，常有人工翻译。两者用的都是**非官方、无文档的接口**，随时可能变动或失效，也可能违反这些服务的条款。网易云由扩展借你自己在 Chrome 里的 music.163.com 登录状态去取，开启后弹窗会请你允许访问 music.163.com。风险自负，需要时设 `ENCORE_SOURCES=lrclib,qqmusic,netease`。

## 怎么用

- 播放器右下角多一个票根按钮（或按 <kbd>⌥ Option</kbd><kbd>L</kbd>）：第一次点开始对时，之后点一下显示／隐藏。
- 工具栏弹窗里有曲目时间轴，可以选显示方式（字幕、侧栏、仅全屏）、字号、翻译和假名。
- 差一点点：<kbd>⌥ Option</kbd><kbd>]</kbd>／<kbd>⌥ Option</kbd><kbd>[</kbd> 让歌词提前／推后 0.25 秒，按视频记住。
- 在播放列表页点**后台全部对好**，整个列表交给后台处理。

## 原理

```
YouTube / B 站页面 ── 扩展（只管画） ── service worker ── 127.0.0.1:8796 本机服务
                                                           │
  yt-dlp 读标题、章节、简介 → 候选歌曲 → LRCLIB 取录音室歌词（每首几份候选）
  上传者字幕／自动字幕，或下载音频 → mlx-whisper 分段听写（先 75 秒，之后每 4 分钟）
  每段：粗定位 + 逐句候选 + 动态规划 → 先出原文 → 再补翻译
  音频指纹：同一场演出的重传直接套用已对好的结果
```

## 隐私

- 服务只听 `127.0.0.1`，拒绝网页来源的请求，只接受扩展和本机工具。
- 不用 cookie、不登录：yt-dlp 只取公开视频。音频听写完立刻删除。
- 会离开本机的：LRCLIB 查询（歌手 + 歌名；免装模式下由浏览器用视频标题去查）；配了翻译后端时，还有要翻译的歌词和认歌用的转写文字。用 Ollama 则什么都不出去。
- 缓存在 `~/Library/Application Support/encore-lyrics`。歌词结果和指纹长期保留（每个视频几 KB）；转写 60 天没用或缓存超过 300 MB 时清掉。

## 设置

全部写在 `~/.config/encore-lyrics/config.env`，参考 [`config.example.env`](config.example.env)。环境变量优先于文件。

| 变量 | 默认 | |
|---|---|---|
| `ENCORE_LLM` | `auto` | `auto`、`gemini`、`openai`、`agy`（Antigravity CLI）、`off` |
| `ENCORE_SOURCES` | `lrclib` | 可加 `qqmusic`、`netease` |
| `ENCORE_TARGET` | `zh-Hans` | 翻译目标语言 |
| `ENCORE_WHISPER` | `mlx-community/whisper-large-v3-turbo`（8GB 内存的 Mac 用 4 位量化的 `-q4` 版） | 听写模型 |
| `ENCORE_PORT` | `8796` | 改了要同步改 `extension/background.js` 里的 `BASE` |

## 许可证

[MIT](LICENSE)。歌词版权归权利人所有；Encore 除了你本机的缓存，不保存也不分发歌词。

## 演示视频出处

演示用了下面几个视频的片段，均由频道方以 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/deed.zh-hans) 发布。改动：每段剪成几秒，叠加了 Encore 的歌词层。

- [SEVENTEEN — 동갑내기 (96ers) + Water + Rain + 청춘찬가 (Cheers to youth) @ Tecate Pa’l Norte 2025](https://www.youtube.com/watch?v=vU1nGlp5XWw), SEVENTEEN
- [WHITE JAM — あいのデータ (Official Live Video)](https://www.youtube.com/watch?v=UbCSMcH6IGI), WHITE JAM Official
- [Teddy Swims — Funeral (NZ Live Acoustic Session)](https://www.youtube.com/watch?v=5v_Z0IfSt8Q), Warner Music New Zealand
- [G.E.M. 鄧紫棋 — 我只在乎你 (Queen of Hearts World Tour, live)](https://www.youtube.com/watch?v=FZSVQRLVFy0), GEM鄧紫棋
