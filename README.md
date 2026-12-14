# Calmly セットアップ

```
calmly/
├─ server.js        … サーバー (曲の自動生成 + 画面の配信)
├─ public/index.html … アプリ本体
├─ pico/main.py     … Pico W に入れるプログラム (1ファイル)
├─ .env.example     … ★APIキーを書く場所 (.env にコピーして使う)
├─ tracks/          … 生成された曲(mp3)が自動で溜まる
└─ data.json        … 利用記録(ふりかえり・称号)。自動で作られる
```

## 1. APIキーを入れる場所
1. `.env.example` を `.env` という名前でコピーする
2. `.env` の `ELEVENLABS_API_KEY=` の右に、取得したキーを貼る (引用符なし)

キーはサーバー(`server.js`)だけが読みます。`public/index.html`(ブラウザ側)には入れません。

## 2. 起動 (Node.js 18 以上)
```
cd calmly
node server.js
```
Chrome で http://localhost:8080 を開く。
- 起動すると、キーがあれば裏で曲の生成が始まります (最初は曲タイプ7種 × `TRACKS_PER_BUCKET` 曲)。
- 来場者が気分を選ぶたびに、その曲タイプを1曲ずつ増やします (1タイプ最大 `TRACKS_PER_BUCKET`+2 曲まで)。
- 1日の生成回数は `MAX_GENERATIONS_PER_DAY` で止まります。
- できた曲は15秒ごとに自動でプレイリストへ入り、再生時は聴かれた回数の少ない曲から選びます。
- 曲が無いタイプ・サーバーが落ちたときは、内蔵のエレピ音源で再生します。
- 事前に作っておきたい曲は、`tracks/` に `tune-0_好きな名前.mp3` の形式で置けば使われます (タイプ名: reset-0〜2, tune-0〜3)。

## 3. Pico W (ファイルは `pico/main.py` の1つだけ)
Pico W は「受け取った色を全LEDに表示するだけ」です。色・明るさ・なめらかさ・ビートの反映は、すべてアプリ側で計算して送ります。

1. MicroPython (Pico W 用) を書き込み、PCで `mpremote mip install aioble` を実行する
2. `main.py` 上部の `NUM_LEDS` と `PIN_NUM` を確認する (初期値: 10個 / GP0)
3. `main.py` として Pico W に保存して電源を入れる → 赤が1つずつ点灯すれば配線OK (`BOOT_TEST = False` で省略可)
4. アプリのセッション画面で「LEDを接続」→ `Calmly` を選ぶ

- 通信: 3バイト (R, G, B) を約25回/秒。切断されると消灯します。
- LEDの明るさ上限は、アプリ側の `public/index.html` の `LED_MAX` (初期値 0.5) で変えます。Pico側の `MAX_LEVEL` は安全用の切り詰めです。
- NeoPixelは外部5V電源から給電し、GNDはPico Wと共通にしてください。

### デバッグ
- USBシリアル (Thonny) に `ready` / `connected` / `disconnected` / `bad packet` / `error:` が出ます。`DEBUG = True` で受信した色も1回ごとに表示します。
- アプリ無しの確認: スマホの nRF Connect で `Calmly` に接続し、サービス `6E400001-B5A3-F393-E0A9-E50E24DCCA9E` の特性 `…0002` に 16進数 `FF0000` を書き込むと赤が光ります。
- `Calmly` が出ない場合: シリアルに `advertising payload too long` が出ていないか確認 (出たら `name` を短くする)。
- 接続できるのに光らない場合: アプリが再生中か、ブラウザのタブが裏に回っていないかを確認してください。

## 注意
- Bluetooth は Chrome / Edge (PC・Android) のみ。iPhone の Safari は非対応です。
- `localhost` で開くのが前提です (Bluetoothは https か localhost でのみ動きます)。
- `.env` は公開しないでください。

## 記録と図鑑
- セッションの記録と獲得した称号は、ブラウザ内とサーバーの `data.json` の両方に自動保存されます。
- `http://localhost:8080` を **Firefox で開いても、Chrome と同じ記録・図鑑が見られます** (サーバーを起動している間)。
  ただしLED連携(Bluetooth)は Chrome / Edge のみ対応です。
- 記録を消したいときは、図鑑ページ下の「記録と称号をすべて消す」を押してください。
- `data.json` をコピーしておけば、記録のバックアップになります。

## 曲の流れ
- 曲はアプリが自動で選び、再生が終わると次の曲に進みます。AI生成曲が増えると、プレイリストに加わります。
- 合わない曲は「次の曲へ」で飛ばせます。「この曲は苦手」を押すと、その曲は今後流れません。
