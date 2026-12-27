# aerogu-battery-android

ZMK分割キーボード（aerogu34など）用のAndroidアプリ。PCなしで次のことができる。

- 左右の電池残量をホーム画面のウィジェットに出す（15分ごと、接続時、タップで更新。20%以下は赤）
- DYA Studioの画面で、ペアリングしたままキーの割り当てを試す
- 試した割り当てをGitHubのキーマップに書き、FWをビルドし、USBで書き込む

## 決まり

- キーマップの正本はGitHub。キーボード本体のフラッシュには保存しない（`studio/src/guard.ts` が、許可した命令以外を止める）
- 反映できるのはキーの割り当てだけ。マクロ、コンボ、トラックボール、レイヤーの増減は表示のみ
- ビルドに失敗したら、GitHubのキーマップを自動で元に戻す
- `settings_reset` は選択肢に出さない。FWはUF2の中身（nRF52840用、書き込み先、欠け）を調べてから書き込む
- ペアリングの解除や設定リセットはしない

## 電池

- 値が2つで、片方だけ User Description が「Peripheral」なら、それを左、残りを右とする。それ以外は「1」「2」
- 左の0%は切断中の可能性があるので「--」と表示する
- 30分以内の値の幅が20%以上なら「測定不安定」と表示する。充電の開始直後や終了直後にも出る

## 権限と通信

- `BLUETOOTH_CONNECT`（スキャンと位置情報は使わない）と `INTERNET`（api.github.com と、そこから案内されるFWの保存先だけ）
- GitHubのアクセスキーは Android Keystore で暗号化して端末内に置く。必要な権限は Contents: write と Actions: read

## 必要なFW

- 電池: `CONFIG_ZMK_SPLIT_BLE_CENTRAL_BATTERY_LEVEL_PROXY=y` と `..._FETCHING=y`
- キーマップ編集: `CONFIG_ZMK_STUDIO=y`。元のキーマップとの照合には zmk-feature-fast-keymap があるとよい
- 書き込みモードへの自動切り替え: zmk-module-devtool。ないときは手動の案内を出す

## 構成とビルド

- `app/`: Android（Kotlin、外部ライブラリなし）
- `studio/src/`: キーマップの書き換え、保存命令の遮断、GitHubからの反映（TypeScript、`npm test`）
- `studio/dya/`: [cormoran/dya-studio](https://github.com/cormoran/dya-studio) を固定した版で取得し、`android.patch` を当ててビルドする
- GitHub Actionsが全ブランチでテストし、mainでは署名済みAPKをReleasesに置く。署名鍵はSecretの `ANDROID_SIGNING` だけに置く

## ライセンス

AGPL-3.0（[LICENSE](LICENSE)）

DYA Studio: Copyright (c) cormoran、AGPL-3.0。このアプリでの変更は `studio/dya/` にある。
