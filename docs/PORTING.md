# ほかの機器への移植

2026-12-28、本人の希望: Mac（これから購入）、Windows、iPhone、iPadでも使いたい。

- **Mac と Windows: 作った（0.14.0、ブランチ `desktop`）。本物のキーボードではまだ確かめていない。**
- iPhone と iPad: 計画だけ。

## そのまま使えるもの

画面と判断（`studio/src`）は全部。機器ごとに作るのは、`AeroguApp` と `AeroguBle` の橋渡しだけ（一覧は ARCHITECTURE.md「橋渡し」）。

## Mac と Windows（`desktop/`）

対応: Apple シリコンのMac、64ビットのWindows 10と11。IntelのMacは対象外。

| ファイル | 役目（Androidでの相手） |
|---|---|
| src/main.ts | 窓、メニューバーとタスクトレイ、ログイン時の起動（MainActivity） |
| src/preload.ts | 画面に見せる関数。`AeroguApp` と `AeroguBle` |
| src/bridge.ts | 画面からの頼みに答える（MainActivityの `perform`） |
| src/battery.ts | 残量の判断（BatteryState、BatteryLabel）。**片方を直したら両方直す** |
| src/uf2.ts、drive.ts、github.ts、usb.ts、store.ts | Uf2、Flasher、Github、UsbLink、BatteryStoreと同じ |
| src/face.ts | 残量のアイコンの絵 |
| src/ble.ts | 下の補助プログラムを動かして、1行ずつのJSONで話す |
| ble/ | Bluetoothの補助プログラム `aerogu-ble`（Rust、部品は `bluest`） |

### 決めたことと理由

- **Bluetoothは、画面のWeb Bluetoothではなく `bluest`。** OSがキーボードとしてつないでいる相手に、そのままつなげる。ZMK公式のStudioアプリと zmk-battery-center（どちらもMacとWindows）が同じ部品を使っている
- OSがつないでいる相手だけを見る。探さない、ペアリングしない、起こさない。3秒おきに接続を見て、つながったらすぐ残量を読む
- **ケーブルでも読める。** ZMKは、今の入力先の側（USBかBluetooth）にしか返事をしない。そこで、ケーブルのキーボードに名前を1回だけ聞き、0.7秒以内に合う返事があればUSB、なければBluetoothで話す（`cableStudio`）
- Bluetoothが使えないときは、「切り替え」→「USBケーブルのキーボードを使う」。残量は出ない
- 窓を閉じても終わらず、残量を出し続ける。終わるのは、アイコンのメニューの「終了」
- アクセスキーは `safeStorage`（Macはキーチェーン、WindowsはDPAPI）。画面のJavaScriptには渡さない
- Windowsのポートの番号は、キーボードの番号ではない。親の機器から読む（`serialOf`）。読めなければ、左右の取り違えの検査だけを飛ばす（FWの中身での左右の検査は残る）

### 署名と、初回の警告

正式な署名はしていない。初回だけ、手で許可が要る。

- Mac: 開くと止められるので、システム設定 →「プライバシーとセキュリティ」→「このまま開く」。版を上げるたびに、Bluetoothの許可とキーチェーンの確認がもう一度出る見込み（署名が版ごとに変わるため）。なくすには Apple Developer Program（年99ドル）
- Windows: 青い画面で「詳細情報」→「実行」

### 確かめ方

- `AEROGU_FW=<.uf2のフォルダ> bash desktop/test/run.sh`（Linux）。本物のアプリと補助プログラムを、模擬のGitHub、キーボード、ブートローダー、Bluetoothで通しで動かす。USBはOSの本物のシリアルポートを通る
- Actionsの「Mac and Windows」。両方のOSの上で、作る、入れる、起動する、終わるまで（`test/smoke.mjs`）。出来たファイルは90日置かれる（取り出すにはGitHubへのログインが要る）。最新は [40388a8 のビルド](https://github.com/yusukekitazo/aerogu-battery-android/actions/runs/52288713525)

### 実機で最初に見ること（この順）

1. ペアリング済みのキーボードが、最初の画面に名前で出る
2. 左右の残量が出る
3. 「キー」で「選ぶとすぐ試し打ちできます」と出る
4. ケーブルをさして、右手、左手の順にFWを書く

1で出ないときは、2と3をケーブルで試す。

## iPhone と iPad

- 形: WKWebView と CoreBluetooth の小さなSwiftアプリ。ビルドにはMac（またはActionsの `macos`）が要る
- できる見込み: 残量、キーの変更とGitHubへの反映、試し打ち、ペアリングの状況、ホーム画面のウィジェット（更新の間隔はiOSが決める）
- FWの書き込み: アプリからのUSBシリアルは使えない。「ファイル」アプリでUF2をドライブへ写す案内になる。**写せるかは未確認**
- 配り方: 無料のApple IDでは7日で開けなくなり、入れ直しが要る。続けて使うには年99ドルのApple Developer Program（TestFlight）

## 順番

1. ~~Mac と Windows を作る~~
2. 実機で、上の4つを確かめる（MacかWindowsが手に入ってから）
3. iPhone と iPad（年99ドルを払うか、本人が決めてから）
