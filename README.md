# aerogu-battery-android

aerogu34（ZMK分割キーボード）の左右の電池残量をAndroidに表示するアプリ。

- 右手 = central、左手 = peripheral
- 前提FW設定（右手側）: `CONFIG_ZMK_SPLIT_BLE_CENTRAL_BATTERY_LEVEL_PROXY=y` と `CONFIG_ZMK_SPLIT_BLE_CENTRAL_BATTERY_LEVEL_FETCHING=y`
- このアプリはキーボードのFW、キーマップ、ペアリングを変更しない

## 段階

- 第1段: 読めた値を画面に出す（実機で左右2つの値を確認）
- 第2段（現在）: ホーム画面ウィジェット。タップで更新（実機未確認）
- 第3段: 15分ごとの自動更新、接続時の更新、20%以下の色変え

## 仕様

- 権限は `BLUETOOTH_CONNECT` のみ。スキャンと位置情報は使わない
- キーボードが接続中のときだけ読み、終わったらGATTを閉じる
- Battery Service (0x180F) を全部調べ、Battery Level (0x2A19) を1件ずつ読む
- 値が2つで、片方だけ User Description が「Peripheral」なら、それを左、残りを右とする。それ以外は「1」「2」と表示する
- 左の0%は切断中の可能性があるので「--」と表示する
- 30分以内の値の幅が20%以上なら「測定不安定」と表示する。充電の開始直後や終了直後にも出る
- 読めなかったときは、前回の値を薄く表示し、読んだ時刻を残す

## ビルドと配布

- GitHub Actionsが全ブランチでテストとコンパイルを行い、mainでは署名済みAPKをReleasesに置く
- 署名鍵はGitHub Secretの `ANDROID_SIGNING` だけに置く。リポジトリには入れない

## ライセンス

AGPL-3.0（[LICENSE](LICENSE)）
