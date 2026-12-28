# ほかの機器への移植（計画。まだ何も作っていない）

2026-12-28、本人の希望: Mac（これから購入）、Windows、iPhone、iPadでも使いたい。

## そのまま使えるもの

画面と判断（`studio/src`）は全部。機器ごとに作るのは、`AeroguApp` と `AeroguBle` の橋渡しだけ（一覧は ARCHITECTURE.md「橋渡し」）。

## Mac と Windows

- 形: Electron。同じ画面を読み込み、橋渡しをNodeで書く。GitHub Actionsの `macos` と `windows` で作れる
- FWの書き込みと、USBケーブルでの読み取り、試し打ちは、USBシリアルでできる見込み（`usb.ts` と `firmware.ts` がそのまま使える）
- Bluetooth: OSがキーボードとして接続中の相手に、アプリからもつなげるかを**最初に実機で確かめる**。Windowsでは、接続中のキーボードがWeb Bluetoothの一覧に出ないという報告がある。だめならOSの機能（Mac: `retrieveConnectedPeripherals`、Windows: WinRT）を直接使うか、USBだけにする
- FinderでのUF2のコピーは、macOS 13と14でエラーが出ることがある（ZMKの説明書）。シリアルで書くので影響しない見込み
- 配り方: 署名なしだと、MacのGatekeeperとWindowsのSmartScreenが初回に止める。本人だけなら手で許可できる。Macの正式な署名と公証には、Apple Developer Program（年99ドル）が要る
- ウィジェット: Androidの部品は使えない。メニューバー（Mac）とタスクトレイ（Windows）に残量を出す
- アクセスキーは、Electronの `safeStorage`（キーチェーン、DPAPI）に入れる。画面のJavaScriptには渡さない

## iPhone と iPad

- 形: WKWebView と CoreBluetooth の小さなSwiftアプリ。ビルドにはMac（またはActionsの `macos`）が要る
- できる見込み: 残量、キーの変更とGitHubへの反映、試し打ち、ペアリングの状況、ホーム画面のウィジェット（更新の間隔はiOSが決める）
- FWの書き込み: アプリからのUSBシリアルは使えない。「ファイル」アプリでUF2をドライブへ写す案内になる。**写せるかは未確認**
- 配り方: 無料のApple IDでは7日で開けなくなり、入れ直しが要る。続けて使うには年99ドルのApple Developer Program（TestFlight）

## 順番

1. Mac と Windows（同じ作り。Windowsで先に試せる）
2. Macで、BluetoothとUSBの確認
3. iPhone と iPad（年99ドルを払うか、本人が決めてから）
