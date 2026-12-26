<p align="right"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <b>日本語</b></p>

<img src="docs/cover.png" width="100%" alt="Encore のカバー：歌手が線で消された歌詞を飛び越え、次の一行に着地する。客席では観客が手を上げている。">

# Encore

<p><img alt="Chrome extension" src="https://img.shields.io/badge/Chrome-extension-3fd6c6?logo=googlechrome&logoColor=white"> <img alt="Live mode: Apple Silicon Mac" src="https://img.shields.io/badge/%E3%83%A9%E3%82%A4%E3%83%96-Apple%20Silicon%20Mac-555?logo=apple"> <img alt="MIT" src="https://img.shields.io/badge/license-MIT-555"></p>

YouTube と bilibili の**ライブ映像**に、タイミングの合った対訳歌詞を表示する Chrome 拡張です。フルライブ、フェス、メドレー、カバーに対応します。実際に歌われた内容を聞き取り、スタジオ版の歌詞を一行ずつ合わせるので、テンポが落ちても、一番を飛ばしても、三曲続けて演奏しても歌詞がずれません。

**使い方は二通り。** 拡張機能だけ：公式 MV とスタジオ音源、どのパソコンの Chrome でも。ローカルサーバーを追加：ライブ映像、フルライブ、翻訳、ふりがな（Apple Silicon の Mac）。

https://github.com/user-attachments/assets/29f2fac5-c52b-4000-9b77-1ecfea0ddb61

<sub>デモ：韓国語、日本語（ふりがな付き）、英語、中国語のライブ映像に、それぞれ訳を付けて表示（中国語は英訳）。最後はポップアップで、動画の縮小画面上の歌詞をドラッグすると、ページ上の歌詞も一緒に動きます。映像の出典は末尾にあります。</sub>

## できること

- **スタジオ版ではなく、その日の演奏に合わせる。** 演奏そのものに一行ずつ合わせるので、テンポの変化、長いイントロ、飛ばしたパートにも崩れません。
- **フルライブ。** チャプター、概要欄のセットリスト、コメント欄のセットリスト、または（任意で）言語モデルによる文字起こしの読み取りで曲を特定し、曲が変わると歌詞も自動で切り替わります。
- **対訳。** 原文の下に訳（初期設定は簡体字中国語）を表示し、日本語の漢字にはふりがなを付けます。
- **二回目はすぐ表示。** 結果はずっと保存されます。同じ公演の再アップロードも音声フィンガープリントで見分け、結果を使い回します。
- **プレイリストをバックグラウンドで。** リストごと預けておけば空き時間に準備します。開いた動画はいつも最優先です。

## 動作環境

拡張機能だけなら Chrome があれば十分です。ローカルサーバーには次が必要です：

- **Apple Silicon** の Mac（M1 以降）。文字起こしは [mlx-whisper](https://github.com/ml-explore/mlx-examples/tree/main/whisper) でローカルに実行します。Intel Mac、Windows、Linux には今のところ対応していません。
- Google Chrome（またはパッケージ化されていない拡張機能を読み込める Chromium 系ブラウザ）
- [Homebrew](https://brew.sh)：足りない `uv`、`yt-dlp`、`ffmpeg`、`node` をインストーラーが入れるのに使います
- 約 3 GB の空き容量（Python 環境と Whisper モデル）

## インストール

**まずはサーバーなしで試す。** 緑の **Code** → **Download ZIP** で取得・展開し、`extension` フォルダだけを読み込みます（下の手順 1–2。`./install.sh` は不要）。公式 MV とスタジオ音源なら、チケット型ボタンを押すと 1 秒ほどで LRCLIB の同期歌詞が出ます。ライブ映像、翻訳、ふりがなにはローカルサーバーが必要で、ポップアップからインストールコマンドをコピーできます。

```bash
git clone https://github.com/Rexxall/encore-lyrics.git
cd encore-lyrics
./install.sh
```

インストーラーは Apple Silicon かどうかを確認し、上のツールと Python 環境を用意して、ローカルサーバーをログイン時に自動起動するよう登録し（`127.0.0.1:8796`、LaunchAgent 名 `local.encore-lyrics`）、最後に `chrome://extensions` を開きます。そこで：

1. 右上の**デベロッパー モード**をオンにします。
2. **パッケージ化されていない拡張機能を読み込む**を押し、`extension` フォルダを選びます。パスはクリップボードに入っているので、ファイル選択画面で <kbd>⌘</kbd><kbd>⇧</kbd><kbd>G</kbd> を押して貼り付けてください。

インストール直後から、本機サーバーが Whisper モデル（約 1.6 GB）をバックグラウンドで一度だけダウンロードします。2 MB/s なら約 15 分です。終わる前に開いた動画はダウンロードを待ち、進み具合が画面に出ます。

```bash
./install.sh --restart   # 設定を変えたあとに再起動
./install.sh --remove    # サーバーを止め、自動起動を解除
```

## 翻訳（任意）

モデルを設定しない場合は原文だけを表示し、曲はタイトル、チャプター、概要欄から特定します。モデルがあると訳が付き、セットリストのないライブでも曲を特定できます。

- **ローカルの [Ollama](https://ollama.com)：** Ollama が起動していて会話モデルを入れてあれば（例：`ollama pull qwen2.5:7b`）、Encore が自動で使います。Mac の外に何も出ず、設定もいりません。
- **ポップアップで設定：** ツールバーのポップアップ最下部の **Translate**（中国語表示では「翻译」）を開き、Gemini、OpenAI 互換 API、ローカルの Ollama モデルから選び、必要ならキーを貼り付け、訳す言語を選んで **Save** を押します。すぐに反映され、それ以降にタイミングを合わせる動画に使われます。

ポップアップは `~/.config/encore-lyrics/config.env` を書き換えます。このファイルを直接編集して `./install.sh --restart` を実行してもかまいません：

| バックエンド | 設定 |
|---|---|
| Google Gemini API | `GEMINI_API_KEY=...` |
| OpenAI または互換 API | `ENCORE_OPENAI_BASE_URL=https://api.openai.com/v1`、`ENCORE_OPENAI_API_KEY=...`、`ENCORE_OPENAI_MODEL=gpt-4o-mini` |
| ローカルの [Ollama](https://ollama.com)（Mac の外に何も出ません） | `ENCORE_OPENAI_BASE_URL=http://127.0.0.1:11434/v1`、`ENCORE_OPENAI_MODEL=qwen2.5:7b` |
| オフ | `ENCORE_LLM=off` |

訳す言語は `ENCORE_TARGET` で変えられます（初期値 `zh-Hans`）。設定ファイルはリポジトリの外に置かれ、権限は `600` です。キーはこのファイルにだけ保存され、ポップアップには末尾 4 文字しか渡りません。

## 歌詞の取得元

- **[LRCLIB](https://lrclib.net)**（初期設定）：コミュニティが作る無料・オープンな同期歌詞データベースです。Encore は実行時にアーティスト名と曲名で検索するだけで、リポジトリにも拡張機能にも歌詞は含まれていません。LRCLIB のメンテナーと投稿者の皆さんに感謝します。
- **動画自体の字幕**（常に使用）：投稿者の字幕と YouTube の自動字幕で何が歌われたかを判断し、ないときだけローカルで文字起こしします。投稿者の中国語字幕があれば、それを訳として使います。
- **QQ 音楽**と **NetEase Cloud Music**（初期設定ではオフ）：中国語・日本語・韓国語の曲に強く、人の手による訳が付いていることも多いです。どちらも**非公式で仕様が公開されていないエンドポイント**を使うため、いつ変わったり使えなくなったりしてもおかしくなく、各サービスの規約に反する可能性もあります。NetEase は、Chrome でログインしているあなた自身の music.163.com のセッションを使って拡張機能が取得します。有効にすると、ポップアップが music.163.com へのアクセス許可を求めます。自己責任で `ENCORE_SOURCES=lrclib,qqmusic,netease` を設定してください。

## 使い方

- プレーヤー右下にチケット型のボタンが出ます（<kbd>⌥ Option</kbd><kbd>L</kbd> でも可）。一回目でタイミング合わせが始まり、その後は歌詞の表示・非表示を切り替えます。
- ツールバーのポップアップでは、セットリストのタイムラインを見ながら、表示方法（字幕、サイドパネル、全画面のみ）、文字の大きさ、訳、ふりがなを選べます。
- 少しずれるときは <kbd>⌥ Option</kbd><kbd>]</kbd>／<kbd>⌥ Option</kbd><kbd>[</kbd> で 0.25 秒ずつ前後に動かせます。動画ごとに記憶します。
- プレイリストのページで **Prepare all in background**（英語表示の場合。中国語表示では「后台全部对好」）を押すと、リスト全体を順に処理します。

拡張機能の画面は Chrome の言語に合わせて中国語か英語で表示されます（中国語以外は英語）。

## しくみ

```
YouTube / bilibili ── 拡張機能（描画のみ） ── service worker ── 127.0.0.1:8796 ローカルサーバー
                                                                 │
  yt-dlp：タイトル、チャプター、概要欄 → 曲の候補 → LRCLIB：スタジオ版の歌詞（各曲いくつか）
  投稿者字幕／自動字幕、または音声をダウンロード → mlx-whisper で分割して文字起こし（最初 75 秒、以降 4 分ごと）
  分割ごとに：大まかな位置決め + 行ごとの候補 + 動的計画法 → 原文を表示 → 訳を追加
  音声フィンガープリント：同じ公演の再アップロードは既存の結果を使い回す
```

## プライバシー

- サーバーは `127.0.0.1` だけで待ち受け、Web ページからのリクエストは拒否します。呼び出せるのは拡張機能とローカルのツールだけです。
- Cookie もログインも使いません。yt-dlp は公開動画だけを取得し、音声は文字起こしが終わるとすぐ削除します。
- Mac の外に出るもの：LRCLIB への検索（アーティスト名 + 曲名。サーバーなしのモードではブラウザが動画タイトルから検索）と、翻訳バックエンドを設定した場合に限り、訳す歌詞と曲の特定に使う文字起こしです。Ollama なら何も出ません。
- キャッシュは `~/Library/Application Support/encore-lyrics`。歌詞の結果とフィンガープリントは残し（動画ごとに数 KB）、文字起こしは 60 日使わなかったとき、またはキャッシュが 300 MB を超えたときに消します。

## 設定

設定はすべて `~/.config/encore-lyrics/config.env` に書きます。[`config.example.env`](config.example.env) を参照してください。環境変数がファイルより優先されます。

| 変数 | 初期値 | |
|---|---|---|
| `ENCORE_LLM` | `auto` | `auto`、`gemini`、`openai`、`agy`（Antigravity CLI）、`off` |
| `ENCORE_SOURCES` | `lrclib` | `qqmusic`、`netease` を追加可能 |
| `ENCORE_TARGET` | `zh-Hans` | 訳す言語 |
| `ENCORE_WHISPER` | `mlx-community/whisper-large-v3-turbo`（メモリ 8GB の Mac では 4 ビット量子化の `-q4` 版） | 文字起こしモデル |
| `ENCORE_PORT` | `8796` | 変えた場合は `extension/background.js` の `BASE` も変更 |

## ライセンス

[MIT](LICENSE)。歌詞の権利は各権利者に帰属します。Encore はローカルのキャッシュ以外に歌詞を保存・配布しません。

## デモ映像の出典

デモには以下の動画の一部を使っています。いずれもチャンネルが [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/deed.ja) で公開しているものです。変更点：各数秒に切り出し、Encore の歌詞表示を重ねています。

- [SEVENTEEN — 동갑내기 (96ers) + Water + Rain + 청춘찬가 (Cheers to youth) @ Tecate Pa’l Norte 2025](https://www.youtube.com/watch?v=vU1nGlp5XWw), SEVENTEEN
- [WHITE JAM — あいのデータ (Official Live Video)](https://www.youtube.com/watch?v=UbCSMcH6IGI), WHITE JAM Official
- [Teddy Swims — Funeral (NZ Live Acoustic Session)](https://www.youtube.com/watch?v=5v_Z0IfSt8Q), Warner Music New Zealand
- [G.E.M. 鄧紫棋 — 我只在乎你 (Queen of Hearts World Tour, live)](https://www.youtube.com/watch?v=FZSVQRLVFy0), GEM鄧紫棋
