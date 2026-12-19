// Interface language: Chinese when Chrome's UI language is Chinese, English otherwise.
// The Chinese text in the code is the key; T("…{0}…", x) returns it as is or its English entry with {0}, {1} filled.
// T.server() translates the status text the local server sends (stages, queue reasons, errors).
(() => {
  const zh = /^zh/i.test(chrome.i18n.getUILanguage());
  const EN = {
    // popup
    "打开一个 YouTube 或 B 站视频": "Open a YouTube or Bilibili video",
    "免装模式": "No-server mode",
    "保存并试译一句…": "Saving, translating one line to test…",
    "已保存，但试译失败：{0}": "Saved, but the test translation failed: {0}",
    "试译成功：{0}": "Test translation: {0}",
    "官方 MV 和录音室版直接出歌词": "Official videos and studio uploads get lyrics right away",
    "现场版 + 翻译": "Live + translation",
    "复制安装命令": "Copy command",
    "怎么装 ↗": "Install guide ↗",
    "已复制": "Copied",
    "粘到“终端”里回车": "Paste it into Terminal and press Return",
    "打开“终端”，粘贴后回车。装好后这张票会自己消失": "Open Terminal, paste, press Return. This ticket goes away once it is installed",
    "免装模式只对得上官方 MV 和录音室版": "No-server mode only matches official videos and studio uploads",
    "没开本机服务：免装模式只对得上官方 MV 和录音室版": "No local server: no-server mode only matches official videos and studio uploads",
    "免装模式 · {0} · {1} 句": "No-server mode · {0} · {1} lines",
    "歌词字号": "Lyrics size",
    "开始对时": "Start aligning",
    "仍然对时": "Align anyway",
    "译": "Tr",
    "翻译": "Translate",
    "假名": "Furigana",
    "字幕": "Overlay",
    "侧栏": "Side",
    "仅全屏": "Fullscreen",
    "靠下": "Low",
    "抬高": "High",
    "对时": "Timing",
    "歌词提前 0.25 秒": "Lyrics 0.25 s earlier",
    "歌词推后 0.25 秒": "Lyrics 0.25 s later",
    "归零": "Reset",
    "这个视频不显示": "Hide on this video",
    "在这个视频显示": "Show on this video",
    "重新对时": "Align again",
    "打开视频就对时": "Align when a video opens",
    "提前对好列表下一首": "Prepare the next video in the list",
    "后台队列": "Background queue",
    "后台全部对好": "Prepare all in background",
    "后台什么时候跑": "When background jobs run",
    "暂停": "Paused",
    "夜里或空闲": "At night or when idle",
    "随时": "Any time",
    "本机服务": "Local server",
    "快捷键": "Shortcuts",
    "开关歌词": "Show / hide lyrics",
    "点票根": "click ticket",
    "画中画": "Picture-in-picture",
    "歌词提前／推后": "Lyrics earlier / later",
    "画中画里": "In picture-in-picture",
    "字号": "Text size",
    "本机服务没响应": "Local server not responding",
    "正在处理你打开的视频": "Working on the video you opened",
    "在仓库里运行 ./install.sh --restart": "Run ./install.sh --restart in the repository",
    "官方音轨对时": "Aligned to the studio track",
    "视频自带字幕": "From the video's captions",
    "听歌对时": "Aligned by listening",
    "复用同场演出": "Reused from the same performance",
    "歌词 {0}": "Lyrics: {0}",
    "、": ", ",
    "人工翻译": "human translation",
    "部分人工翻译": "partly human translation",
    "模型翻译": "machine translation",
    "播放列表": "Playlist",
    "打开一个视频再试": "Open a video and try again",
    "{0} 位歌手": "{0} artists",
    "{0} 首": "{0} songs",
    "歌词会出现在这里": "Lyrics will show here",
    "字号 {0}%": "Size {0}%",
    "设置": "Settings",
    "歌词位置和字号：上下拖动换位置，拖右下角改字号": "Lyrics position and size: drag up or down to move, drag the corner to resize",
    "歌与歌之间": "Between songs",
    "这个视频": "This video",
    "还没对过时": "Not aligned yet",
    "本机服务没开": "The local server is not running",
    "上次没对上，可以再试一次": "The last attempt failed; try again",
    "不是音乐视频，已跳过": "Not a music video, skipped",
    "对时中…": "Aligning…",
    "没认出能对上的歌": "No matching songs found",
    "下一首不是音乐，不用准备{0}": "Next video isn't music{0}",
    "下一首已对好{0}": "Next video is ready{0}",
    "下一首没找到歌词{0}": "No lyrics for the next video{0}",
    "下一首准备中 {0}%{1}": "Preparing next video {0}%{1}",
    "下一首：看是不是音乐{0}": "Next video: checking if it's music{0}",
    "下一首排队中，这首对完就开始{0}": "Next video is queued after this one{0}",
    "下一首没对上{0}": "Next video failed{0}",
    "下一首已交给后台{0}": "Next video handed to the background{0}",
    "这首对好后开始准备下一首{0}": "Next video starts once this one is done{0}",
    "这个视频的分 P": "Parts of this video",
    "这个播放列表": "This playlist",
    "整个列表放到后台对好": "Prepare the whole list in the background",
    "{0} 个都对好了": "All {0} ready",
    "{0} 个打不开": "{0} failed",
    "正在跑": "running",
    "正在读列表…": "Reading the list…",
    "已加入后台": "Added to the background",
    "没读到视频": "No videos found",
    "允许读取网易云": "Allow NetEase",
    "网易云歌词源已开启，需要允许扩展访问 music.163.com": "NetEase is enabled on the server; the extension needs access to music.163.com",
    "服务": "Service",
    "关闭": "Off",
    "OpenAI 兼容": "OpenAI-compatible",
    "Ollama（本机）": "Ollama (local)",
    "获取 Gemini key ↗": "Get a Gemini key ↗",
    "地址": "Base URL",
    "模型": "Model",
    "没检测到 Ollama，去下载 ↗": "Ollama not found: download ↗",
    "翻译成": "Translate into",
    "保存": "Save",
    "已保存 {0}": "Saved {0}",
    "粘贴 API key，只存在本机": "Key stays on this Mac",
    "没有就留空": "Leave empty if none",
    "先填 API key": "Enter an API key first",
    "填上地址和模型": "Fill in the base URL and model",
    "先安装 Ollama 并下载一个模型": "Install Ollama and pull a model first",
    "没保存上：{0}": "Not saved: {0}",
    "已保存，之后对时的视频生效": "Saved. Applies to videos aligned from now on",
    // on the page
    "画中画：视频和歌词一起悬浮 (Alt+P)": "Picture-in-picture: video and lyrics float together (Alt+P)",
    "画中画 (Alt+P)": "Picture-in-picture (Alt+P)",
    "收起歌词": "Collapse lyrics",
    "展开歌词": "Expand lyrics",
    "收起": "Collapse",
    "歌词": "Lyrics",
    "没认出能对上的歌。<br>LRCLIB 里可能没有这首，或者现场改得太多。": "No matching songs found.<br>LRCLIB may not have them, or the live version changed too much.",
    "歌词对好后会出现在这里。": "Lyrics appear here once aligned.",
    "{0} 首 · {1}": "{0} songs · {1}",
    "歌词字号 {0}%": "Lyrics size {0}%",
    "中文歌，歌词放在右侧栏；想放到画面上，在弹窗选「字幕」": "Chinese song: lyrics are in the side panel. To put them on the picture, choose Overlay in the popup.",
    "连不上本机服务，正在重试…": "Can't reach the local server, retrying…",
    "没对上：{0}": "Failed: {0}",
    "处理出错了，再点一次票根重试": "Something went wrong; click the ticket again to retry",
    "已对好 {0} 首 · {1} 句": "Aligned {0} songs · {1} lines",
    "等另外 {0} 个视频先对完": "Waiting for {0} other videos",
    "马上开始": "Starting",
    "准备中": "Preparing",
    "自动对时…": "Aligning automatically…",
    "开始对时…": "Aligning…",
    "这一页没有可以画中画的视频": "No video on this page for picture-in-picture",
    "这个 Chrome 版本还不支持带歌词的画中画": "This Chrome version doesn't support picture-in-picture with lyrics",
    "画中画没打开：先点一下视频画面，再按 Alt+P": "Picture-in-picture didn't open: click the video once, then press Alt+P",
    "Encore 歌词 (Alt+L) · 画中画：Shift+点击或 Alt+P": "Encore lyrics (Alt+L) · Picture-in-picture: Shift-click or Alt+P",
    "这个视频还没对时，点播放器里的票根按钮开始": "Not aligned yet: click the ticket button in the player",
    "仅全屏：全屏时才显示歌词": "Fullscreen only: lyrics show in fullscreen",
    "窗口太窄，侧栏放不下，先用字幕显示": "The window is too narrow for the side panel; showing an overlay",
    "已切到{0}": "Switched to {0}",
    "歌词时间已复原": "Lyrics timing reset",
    "歌词提前 {0} 秒": "Lyrics {0} s earlier",
    "歌词推后 {0} 秒": "Lyrics {0} s later",
  };
  // what the server sends, exact or by pattern
  const SERVER = {
    "让给你正在看的视频": "Making way for the video you're watching", "出错": "Error", "排队中": "Queued",
    "看看是不是音乐…": "Checking if it's music…", "翻译中": "Translating", "读取视频信息": "Reading video info",
    "找评论里的曲目表": "Looking for a setlist in the comments", "查歌词": "Looking up lyrics", "查 YouTube 字幕": "Checking YouTube captions",
    "准备音频": "Preparing audio", "下载音频": "Downloading audio", "比对已处理过的视频": "Comparing with videos already done",
    "完成": "Done", "已暂停": "paused", "内存紧张，等它降下来": "waiting for free memory", "随时": "any time",
    "夜里": "at night", "电脑空闲": "computer idle", "等到夜里 1 点": "waiting for 1 a.m.",
    "等电脑空闲 10 分钟": "waiting for 10 idle minutes", "等夜里或电脑空闲": "waiting for night or idle time",
    "QQ 音乐": "QQ Music", "网易云": "NetEase",
    "翻译已关闭": "translation is off", "key 不对": "wrong key", "key 没有权限": "the key has no access",
    "地址或模型名不对": "wrong address or model name", "额度用完或请求太频繁": "quota used up or too many requests",
    "连不上这个地址": "nothing answers at that address", "25 秒没有回应": "no answer in 25 s", "模型没有返回内容": "the model returned nothing",
    "YouTube 暂时拦了下载，过几分钟再点“重新对时”": "YouTube is blocking downloads for now; try Align again in a few minutes",
  };
  const PATTERNS = [
    [/^听写 (\d+)–(\d+) 分$/, "Transcribing minutes $1–$2"],
    [/^第一次使用：下载听写模型 (.+) · (\d+) 分钟$/, "First run: downloading the speech model $1 · $2 min"],
    [/^排队中 · 前面还有 (\d+) 个$/, "Queued · $1 ahead"],
    [/^yt-dlp 取不到视频信息：/, "yt-dlp can't read the video: "],
    [/^下载音频失败：/, "Audio download failed: "],
    [/^磁盘空间不够：听写模型要 (.+) GB，这块磁盘只剩 (.+) GB$/, "Not enough disk space: the speech model needs $1 GB, the disk has $2 GB free"],
    [/^下载听写模型失败：连不上 huggingface\.co，检查网络。重新打开视频会从头再下$/, "Speech model download failed: can't reach huggingface.co, check the network. Opening a video again restarts it"],
    [/^下载听写模型失败：磁盘写满了。重新打开视频会从头再下$/, "Speech model download failed: the disk is full. Opening a video again restarts it"],
    [/^下载听写模型失败：(.+)。重新打开视频会从头再下$/, "Speech model download failed: $1. Opening a video again restarts it"],
  ];
  const fill = (s, a) => s.replace(/\{(\d)\}/g, (_, i) => a[i] ?? "");
  // Macs call the key Option and print it ⌥; keep "Alt" elsewhere
  const MAC = /Mac/i.test(navigator.userAgentData?.platform || navigator.platform || "");
  const keys = (s) => (MAC && typeof s === "string" ? s.replace(/\bAlt\+/g, "⌥").replace(/Shift\+/g, "⇧") : s);
  const T = (key, ...a) => keys(fill(zh ? key : EN[key] ?? key, a));
  T.zh = zh;
  T.server = (s) => {
    if (zh || !s) return s;
    if (SERVER[s]) return SERVER[s];
    for (const [re, en] of PATTERNS) if (re.test(s)) return s.replace(re, en);
    return s;
  };
  // static HTML: translate text nodes and labels that have an entry
  T.dom = (root) => {
    if (MAC) for (const k of root.querySelectorAll("kbd")) if (k.textContent === "Alt") { k.textContent = "⌥"; k.title = "Option"; }
    if (zh) return;
    document.documentElement.lang = "en";
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      const k = n.nodeValue.trim();
      if (k && EN[k]) n.nodeValue = n.nodeValue.replace(k, EN[k]);
    }
    for (const el of root.querySelectorAll("[aria-label],[title],[placeholder]"))
      for (const at of ["aria-label", "title", "placeholder"]) { const v = el.getAttribute(at); if (v && EN[v]) el.setAttribute(at, EN[v]); }
  };
  globalThis.T = T;
})();
