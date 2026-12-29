# aerogu Studio

ZMK分割キーボード（aerogu34など）用のAndroidアプリ。PCなしで次のことができる。MacとWindows版は [desktop/](desktop/) にある（お試し版、[docs/PORTING.md](docs/PORTING.md)）。

- ウィジェットは1×1、2×1、2×2、2×3、4×1、4×2、4×3。大きいほど、FWの版、設定を開くボタン、7日間のグラフが増える
- 左右の電池残量を、アプリとホーム画面のウィジェットに出す（5〜60分ごとかリアルタイム、接続時、2×2の「更新」ボタンで更新。20%以下は赤）
- キー、コンボ、マクロ、ジェスチャー、トラックボール、スリープの設定を変える
- 変更をGitHubのソースに書き、FWをビルドし、USBで書き込む
- 今の版と最新の版を並べ、「最新にする」で両手を順に書き込む。前の版や手元の `.uf2` も書き込める

仕様、直し方、未解決の不具合は [docs/](docs/) にある。作業するAIは先に [AGENTS.md](AGENTS.md) を読む。

## ほかのキーボードで使う

aerogu34以外のZMK分割キーボードでも使える作りだが、実機ではまだ確かめていない。必要なもの、FWの設定、手順は [docs/OTHER_KEYBOARDS.md](docs/OTHER_KEYBOARDS.md) にある。

## 書き込み

- ブートローダーのUSBシリアルへ直接送る（`studio/src/firmware.ts`、`UsbLink.kt`）。使えないときはUSBドライブへ写す
- 親機側の書き込みモードへの切り替えは、USBかBluetoothで自動。反対の手はリセットボタンか `&bootloader` のキー
- 書く前に、GitHubのSHA-256、ボード、書き込み先（設定の保存場所に重ならないか）、中身がどちらの手のFWかを確かめる。前に書いた手はシリアル番号で見分ける
- 書いたあと、親機側の版をBluetoothで読み直して確かめる（zmk-feature-device-info）。反対の手は、このアプリが書いた版を覚えておく

## 決まり

- 正本はGitHub。変更は、一覧を見て「反映する」を押したときだけ、1つのコミットで書く
- キーは反映前に試し打ちできる。本体のメモリに置くだけで、フラッシュには保存しない（`studio/src/guard.ts` が、許可した命令以外を止める）
- 書き換えるのは該当する値だけ。コメントや並びは残す（`studio/src/dts.ts`、`model.ts`）
- ビルドに失敗したら、GitHubを自動で元に戻す。ほかで変わっていたら書かない
- `settings_reset` は選択肢に出さない。FWはUF2の中身（nRF52840用、書き込み先、欠け）を調べてから書き込む
- ペアリングは、一覧を見て確認画面で押したときだけ消す（zmk-module-ble-management。左右のつながりは消さない）。本体に保存された割り当ては、確認画面で押したときだけ消す

## 変えられないもの

層の追加と削除、タップダンスの中身。GitHubで変える。

## 電池

- 値が2つで、片方だけ User Description が「Peripheral」なら、それを左、残りを右とする。それ以外は「1」「2」
- 左の0%は切断中の可能性があるので「--」と表示する
- 直近6分の値が20%以上の幅で行き来したら「ゆれています」と出し、中央の値を「約80%」のように見せる。1回だけの変化（充電の開始や終了）では出ない
- 再起動直後の0%は測定前の値なので使わず、前回の値を残す。3分以上続くか、前回が20%以下なら0%と表示する

## 権限と通信

- `BLUETOOTH_CONNECT`（スキャンと位置情報は使わない）と `INTERNET`（api.github.com と、そこから案内されるFWの保存先だけ）
- GitHubのアクセスキーは Android Keystore で暗号化して端末内に置く。必要な権限は Contents: write と Actions: read

## 必要なFW

- 電池: `CONFIG_ZMK_SPLIT_BLE_CENTRAL_BATTERY_LEVEL_PROXY=y` と `..._FETCHING=y`
- 試し打ち: `CONFIG_ZMK_STUDIO=y`。なくても編集と反映はできる
- 書き込みモードへの自動切り替え: zmk-module-devtool。ないときは手動の案内を出す

## 構成とビルド

- `app/`: Android（Kotlin、外部ライブラリなし）
- `studio/`: 画面、ソースの書き換え、試し打ち、GitHubからの反映（TypeScript、`npm test`、`npm run build` で `app/src/main/assets/ui` に出る）
- GitHub Actionsが全ブランチでテストし、mainでは署名済みAPKをReleasesに置く。署名鍵はSecretの `ANDROID_SIGNING` だけに置く

## ライセンス

AGPL-3.0（[LICENSE](LICENSE)）

画面の見た目と、USBシリアルの書き込み手順（`serialDfu`）は [4mplelab/zmk-feature-web-firmware-updater](https://github.com/4mplelab/zmk-feature-web-firmware-updater) から（MIT License、Copyright (c) 2024 The ZMK Contributors、2026 4mple Lab、2026 cormoran）。書き込み手順の元は adafruit-nrfutil（BSD-3-Clause）。

ウィジェットは `WidgetFace.kt` が大きさに合わせて1枚の絵として描く。

アイコンは、aerogu34のケース、カバー、キーキャップ、トラックボールの設計データを組み立てて描画したもの。リポジトリ名とアプリの内部名（`jp.aerogu.battery`）は、上書き更新のため最初の名前のまま。

書体: Chakra Petch（ウィジェット）、Zen Kaku Gothic New、Roboto、Roboto Mono（SIL Open Font License 1.1）
