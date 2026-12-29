# DeFormer Player 🎛️

**曲をパートごとに分けて、分けながら聴ける耳コピ用プレーヤー**

Meta FAIR が公開した音源分離 AI「[DeFormer](https://github.com/facebookresearch/DeFormer)」で、曲を最大 **12 パート**（ボーカル・ドラム・ベース・ピアノ・ギター・弦楽器・管楽器など）に分け、パソコン上のブラウザで聴けるアプリです。分離が終わった部分から順に聴けるので、曲全体の処理を待つ必要はありません。

![DeFormer Player の画面](docs/screenshot.jpg)

🎬 デモ動画 / Demo: https://youtu.be/Z7vYhBx84_8

> 🆕 **姉妹アプリ [Stem Fission Player](https://github.com/canid-56/stem-fission-player)**: ボーカル・ドラム・ベース・その他の4パートに分けるなら、こちらが手軽です。**exe をダブルクリックするだけ**で使えて（Python や Hugging Face の登録は不要）、モデルは MIT ライセンスです。日本語 / English 対応。[デモ動画](https://youtu.be/2-vUhWAogMU)
>
> Sister app: **[Stem Fission Player](https://github.com/canid-56/stem-fission-player)** — 4 parts (vocals / drums / bass / other), a one-click Windows exe, MIT-licensed model, English UI. [Demo video](https://youtu.be/2-vUhWAogMU)

> English: a local web UI for Meta FAIR's DeFormer (12-stem music source separation) with progressive playback, a stem mixer and cue markers for transcribing music by ear. Windows: double-click `setup.bat`, then `start.bat`. See [For developers](#開発者向け) below.
> License: CC BY 4.0 — credit "DeFormer Player by canid-56 (https://github.com/canid-56/deformer-player)". DeFormer and its weights are CC BY-NC 4.0 (non-commercial).

---

## できること

- 🎚️ **12 パートに分離**: ボーカル / ドラム / ベース / エレキギター / アコースティックギター / ピアノ / キーボード・シンセ / 弦楽器 / 管楽器 / 音程打楽器 / シタール / 効果音
- ⏯️ **分離しながら再生**: 分離が終わった所から順に再生できます
- 🎧 **パートごとのミキサー**: ソロ（そのパートだけ聴く）、ミュート、音量。原曲との聴き比べ（クロスフェーダー）
- 📍 **耳コピ用マーカー**: 数字キーで場所に印を付け、同じキーでそこから何度でも聴き直し
- 🔍 **拡大表示**: 波形を拡大して細かい場所を確認
- 💾 **書き出し**: パートごとの WAV、好きなバランスで混ぜたミックス（例: ボーカルなしのカラオケ）
- ⏸️ **中断と再開**: 長い曲は途中で止めて、後で続きから分離
- 📂 **他のツールの分離結果も再生**: Demucs などで分けたフォルダも開けます

---

## 動作環境

| | 必要なもの |
|---|---|
| OS | **Windows 10 / 11**（64bit）。Mac / Linux も動きますが試験的です |
| GPU | **NVIDIA の GPU を強くおすすめ**（VRAM 6GB 以上。RTX 4060 Laptop 8GB で動作確認） |
| メモリ | 16GB 以上推奨 |
| ディスク | 空き **10GB** 程度（アプリ本体とライブラリで約 3GB ＋ モデル 0.2〜2GB ＋ 作業用） |
| ネット | 初回のセットアップ時のみ必要（数GB のダウンロード） |
| ブラウザ | Chrome / Edge（最新版） |

### 処理時間の目安（4 分の曲・12 パートの場合）

| 環境 | DeFormer-S（おすすめ） | DeFormer-M（最高品質） |
|---|---|---|
| NVIDIA GPU（RTX 4060 Laptop） | **約 9 分**（曲の長さの約 2.2 倍） | 約 26 分 |
| CPU のみ（Core i7-13620H） | 約 7〜8 時間 | さらに数倍 |

> **GPU がない場合について**: 動きますが、分離はとても遅くなります（数十秒の短い区間なら現実的です）。
> 分離だけ GPU のある PC で行い、結果のフォルダをコピーして「プレーヤーで開く」使い方なら、再生・ミキサー・マーカーは GPU なしでも快適に使えます。
> 分けるパートを減らす（例: ボーカルとドラムだけ）と速くなります。

---

## インストール（Windows）

所要時間: 20〜40 分（ほとんどはダウンロードの待ち時間です）

### 1. このアプリをダウンロードする

1. このページの上にある緑色の **「<> Code」** ボタン →「**Download ZIP**」をクリック
2. ダウンロードした ZIP を右クリック →「**すべて展開**」
3. 展開したフォルダ（`deformer-player-main`）を、わかりやすい場所に置きます
   - おすすめ: `C:\deformer-player` のような、**日本語や空白を含まない場所**
   - 「ダウンロード」フォルダのままでも動きますが、あとで消してしまわないように注意してください

### 2. Hugging Face のアカウントを作る（無料）

DeFormer の AI モデルは「Hugging Face」というサイトで配布されています。

1. <https://huggingface.co/join> でアカウントを作ります（メールアドレスとパスワードだけで作れます）
2. 届いた確認メールのリンクを開いて、メールアドレスを確認します

> モデルを使うための手続き（利用条件への同意など）が必要な場合は、次のセットアップの途中で案内されます。

### 3. セットアップを実行する

1. フォルダの中の **`setup.bat`** をダブルクリックします
   - 「**Windows によって PC が保護されました**」と出たら、「**詳細情報**」→「**実行**」を押してください（インターネットから入手したファイルに出る確認です）
2. 黒い画面（コマンドプロンプト）が開き、自動で準備が進みます
   - Python や AI のライブラリ（数GB）を自動でダウンロードします。10〜20 分かかることがあります
   - Python を自分でインストールする必要はありません（このフォルダ専用に自動で用意されます）
3. 画面の案内に従って進めます

| 画面の表示 | やること |
|---|---|
| `[2/4] Hugging Face へのログイン` | Enter を押すと、URL とコード（例: `ABCD-1234`）が表示されます。その URL をブラウザで開き、コードを入力して「許可（Authorize）」します |
| `[3/4] モデルの利用確認` | `✔ モデルを利用できます` と出れば、何もしなくて大丈夫です。手続きが必要な場合はブラウザでモデルのページが開くので、下の「モデルのページで手続きが必要な場合」を見てください |
| `[4/4] モデルのダウンロード` | 通常は `1`（DeFormer-S だけ・約 176MB）で Enter。GPU があって最高品質を使いたい場合は `2` |
| `🎉 セットアップが終わりました！` | Enter で閉じます |

> 途中で止まってしまっても、もう一度 `setup.bat` を実行すれば、終わったところから続きを進められます。

#### モデルのページで手続きが必要な場合

Hugging Face のモデルページ（<https://huggingface.co/facebook/DeFormer>）の表示は、時期によって変わることがあります。ログインした状態でページを見て、当てはまるものに従ってください。

- **利用条件への同意ボタンや、申請フォームが表示されている** → 内容を確認して同意・送信します（DeFormer は非商用ライセンス CC BY-NC 4.0 です）。終わったら黒い画面に戻って Enter を押します
- **特に何も表示されず、「Files and versions」タブからファイル一覧が見える** → 手続きは不要です。黒い画面に戻って Enter を押してください
- **「申請中（pending）」のような表示になっている** → 承認を待つ必要があります。承認のお知らせが届いたら、もう一度 `setup.bat` を実行してください

### 4. 起動する

**`start.bat`** をダブルクリックすると、少ししてブラウザで DeFormer Player が開きます。

- 黒い画面は**開いたままに**してください（閉じるとアプリが終了します）
- ブラウザが開かないときは、ブラウザで <http://127.0.0.1:8000> を開いてください
- 次回からは `start.bat` をダブルクリックするだけです

### Mac / Linux（試験的）

ターミナルでフォルダに移動して、次を実行します。

```bash
bash setup.sh   # 初回だけ
bash start.sh   # 起動
```

Mac では分離に CPU を使うため、とても遅くなります。

---

## 使い方

### 曲を分離する

1. 左下の「📂 **読み込み元**」で、曲の入ったフォルダを選びます（「変更…」でフォルダを選べます）
   - mp3 / wav / flac / m4a など、ほとんどの音声ファイルに対応しています
   - 曲のファイルを画面にドラッグ＆ドロップしても追加できます
2. 曲をクリックすると、左上の「分離する曲」に入ります
3. モデル（普段は **DeFormer-S**）と、分けたいパートを選びます（パートを減らすと速くなります）
4. 「**分離を開始**」を押します
5. 少しすると右側にパートが並びます。**分離が終わった所から再生できます**

結果は「💾 **書き出し先**」のフォルダ（最初は `ミュージック\DeFormerPlayer`）に、曲ごとのフォルダで保存されます。書き出し先タブから、いつでも開き直せます。

### 耳コピに便利な操作

| 操作 | 動き |
|---|---|
| `Space` | 再生 / 一時停止 |
| `←` `→` | 5 秒戻る / 進む（`Shift` を押しながらだと 1 秒） |
| 数字キー `1`〜`9` `0` | **空きなら今の場所にマーカーを登録、登録済みならそこから再生** |
| `Shift` + 数字キー | 今の場所でマーカーを登録し直し |
| **S**（ソロ） | そのパートだけを聴く（ほかのパートは自動でミュート） |
| **M**（ミュート） | そのパートを消す |
| 原曲 ⇄ リミックス | クロスフェーダーで、元の曲と聴き比べ |
| 🔍 − / ＋ | 横方向の拡大・縮小。ホイールボタンを押したままドラッグで横スクロール |
| `?` | ヘルプ（すべての操作の一覧） |

**例: ベースのフレーズを耳コピする**
1. ベースの **S** を押してベースだけにする
2. フレーズの頭で `1` を押してマーカーを登録
3. 何度でも `1` を押して聴き直す（分かりにくければ ドラム の **S** も押して一緒に聴く）

### そのほか

- **書き出し**: 画面下の「今のミックスを書き出し」で、今の音量・ミュート・ソロの状態のまま WAV を保存します（例: ボーカルをミュートしてカラオケ音源）。各パートの「⬇ wav」で単体のファイルも保存できます
- **中止と再開**: 「中止」を押すと、そこまでを保存するか選べます。保存した曲は後から「▶ 続きから再開」できます
- **他のツールの分離結果を聴く**: パートごとの音声ファイル（`vocals.wav`, `drums.wav` など）が入ったフォルダに「▶ プレーヤーで開く」が表示されます。`mix.wav` / `original.wav` があれば原曲として使います
- ほとんど音の入っていないパートは自動でミュートされ、読み込みもしません（途中から鳴り始めたら自動で解除）

---

## 困ったときは

<details>
<summary><b>「GPU が見つかりませんでした」と出る（NVIDIA の GPU があるのに）</b></summary>

NVIDIA のドライバーが古い可能性があります。<https://www.nvidia.com/ja-jp/drivers/> から最新のドライバーを入れて、PC を再起動してから `setup.bat` をもう一度実行してください。
</details>

<details>
<summary><b>「GPU メモリが不足しました」と出る</b></summary>

- ゲームや動画編集ソフトなど、GPU を使うアプリを閉じてから試してください
- モデルを **DeFormer-S** にしてください（M は多くのメモリを使います）
- ブラウザのタブをたくさん開いている場合も、GPU メモリを使っていることがあります
</details>

<details>
<summary><b>分離がとても遅い</b></summary>

- 画面左上の「GPU:」の表示を確認してください。「CPU」になっている場合は GPU が使われていません（上の項目を参照）
- 分けるパートを減らすと速くなります
- ノート PC は電源につないで、Windows の電源モードを「最適なパフォーマンス」にすると速くなります
</details>

<details>
<summary><b>start.bat を開いてもブラウザが開かない / 「起動できませんでした」と出る</b></summary>

- ブラウザで <http://127.0.0.1:8000> を開いてみてください
- 別のアプリがポート 8000 を使っている場合は、コマンドプロンプトでフォルダに移動して `start.bat --port 8001` で起動し、<http://127.0.0.1:8001> を開いてください
- 先に `setup.bat` が最後まで終わっているか確認してください
</details>

<details>
<summary><b>セットアップで「まだ利用できないようです」から進まない</b></summary>

- モデルのページ（<https://huggingface.co/facebook/DeFormer>）を、**セットアップでログインしたのと同じアカウント**で開いているか確認してください
- 同意ボタンや申請フォームがあれば、同意・送信してください（上の「モデルのページで手続きが必要な場合」）
- 申請の承認に時間がかかることがあります。承認されたら、もう一度 `setup.bat` を実行してください
</details>

<details>
<summary><b>セットアップでライブラリの準備に失敗する</b></summary>

- インターネットに接続されているか、空き容量が 10GB 程度あるか確認してください
- 会社や学校のネットワークでは、ダウンロードが制限されていることがあります
- もう一度 `setup.bat` を実行すると、途中から再開します
</details>

<details>
<summary><b>GPU があるけれど CPU で動かしたい</b></summary>

コマンドプロンプトでフォルダに移動して `start.bat --cpu` で起動してください。
</details>

<details>
<summary><b>音が出ない / 途切れる</b></summary>

- 右上の「マスター」の音量と、PC の音量を確認してください
- 分離中は、再生が分離に追いつくと「分離待ち…」と表示されて止まり、データが届くと自動で再開します。少し待ってから再生すると途切れにくくなります
</details>

---

## アンインストール

1. このアプリのフォルダごと削除します（AI モデルや Python もこの中に入っています）
2. 分離した結果は「書き出し先」のフォルダ（最初は `ミュージック\DeFormerPlayer`）に残っています。不要なら削除してください
3. 完全に消したい場合は、次のフォルダも削除できます
   - `%USERPROFILE%\.local\bin\uv.exe`（セットアップで入れたツール）
   - `%LOCALAPPDATA%\uv`（ダウンロードしたライブラリのキャッシュ）
   - `%USERPROFILE%\.cache\huggingface`（Hugging Face のログイン情報）

---

## ライセンス・利用上の注意

**必ずお読みください。**

- **非商用利用のみ**: DeFormer 本体と AI モデルは Meta による **[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.ja)**（非営利）ライセンスです。このアプリで分離を行う場合も、**個人の練習・研究など非商用の目的に限って**使ってください
- **音源の著作権**: 分離したパートは元の曲の一部です。市販の曲から作ったパートやカラオケ音源を公開・配布・販売することはできません（自分で練習するための利用にとどめてください）
- **このリポジトリ**: **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja)**（条文: [LICENSE](LICENSE)、クレジットの表記と例外: [NOTICE](NOTICE)）。改変・再配布するときは、次のようにクレジットを表示してください
  ```
  DeFormer Player by canid-56 (https://github.com/canid-56/deformer-player), licensed under CC BY 4.0
  ```
  ただし `lowmem.py` は DeFormer のコードを改変したものなので **CC BY-NC 4.0**（非商用のみ）です
- **アイコン**: [game-icons.net](https://game-icons.net)（CC BY 3.0）と Material Design Icons（Apache 2.0）を使っています。詳しくは [CREDITS.md](CREDITS.md)
- このアプリは Meta とは関係のない非公式のツールです

---

## 開発者向け

### 構成

```
backend/          FastAPI サーバー（分離ジョブのキュー、音声配信、フォルダ操作）
  jobs.py         GPU ワーカー: 窓ごとに分離し、確定した区間から配信。中断・再開
  main.py         API（API.md）とビルド済みフロントの配信
  setup.py        初回セットアップ（HF ログイン、モデル取得）
lowmem.py         8GB GPU 向けの省メモリ推論（DeFormer の改変のため CC BY-NC 4.0）
frontend/         React + TypeScript + Vite
  src/audio/engine.ts  Web Audio のマルチトラック再生（分離中の継ぎ足し再生、メーター）
  mock/mockApi.ts      Python なしで UI を試せるモック API
  dist/                ビルド済み（利用者が Node.js を入れなくて済むようにコミットしています）
API.md            フロントとバックエンドの API 仕様
```

### 開発の始め方

```bash
uv sync                          # Python 環境（PyTorch CUDA 版）
uv run python -m backend.setup   # モデルの取得
uv run python -m backend         # http://127.0.0.1:8000

cd frontend
npm ci
npm run dev        # http://localhost:5173 （/api はバックエンドへプロキシ）
npm run dev:mock   # バックエンドなしでモック API を使う
npm run build      # frontend/dist を更新（変更したらコミットしてください）
```

### 8GB GPU で動かすための工夫

公式実装は H100（80GB）前提で、8GB の GPU ではメモリ不足になります。`lowmem.py` で次の変更を行い、出力を変えずに（bf16 の丸め誤差の範囲）ピークメモリを約 6GB → 約 3GB に抑えています。

- デコーダーで 12 パートをまとめて処理せず、パートごとに処理
- 注意（attention）層と MLP を、トークン数で区切って順に処理
- q / k / v の型をそろえ、メモリ効率のよい attention カーネルが使われるように修正
- 窓の重ね合わせ（overlap-add）で確定した区間から順に出力。途中のサンプルからの再開でも、通しで分離した結果と一致

### 謝辞

- [DeFormer](https://github.com/facebookresearch/DeFormer) — Or Tal, Yossi Adi (Meta FAIR / Hebrew University of Jerusalem)
- [game-icons.net](https://game-icons.net), [Material Design Icons](https://pictogrammers.com/library/mdi/)
