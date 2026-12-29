# コードの地図

画面と判断はTypeScript、AndroidにしかできないことはKotlin。画面はAPKに入れたHTMLをWebViewで表示する（外のサイトは開かない）。

```
studio/src (TypeScript)  ──AeroguApp──>  StudioActivity.kt ─> GitHub / USB / 保存 / 電池
                         ──AeroguBle──>  StudioLink.kt   ─> ZMK StudioのRPC（Bluetooth）
ウィジェット             BatteryWidget.kt ─> WidgetFace.kt（1枚の絵を描く）
```

MacとWindowsは、同じ画面を `desktop/` の橋渡しで動かす。地図は [PORTING.md](PORTING.md)。橋渡しの関数や残量の判断を変えたら、両方を直す。画面の中で違うところは `info.system`（Androidでは空）で分ける。

## Kotlin（`app/src/main/java/jp/aerogu/battery/`）

| ファイル | 役目 |
|---|---|
| StudioActivity | WebView、橋渡し（`Bridge` と `perform`）、許可、ファイル選択 |
| BundledWeb | APK内の画面を配る。明るさの判定 |
| hosts.ts（studio/src） | 接続先ごとの設定。west.ymlとキーマップへの書き込み |
| ブランチ `zmk-host` | FWに入れる部品 `zmk-aerogu-host`。`main` には入れない。直したら、新しいコミットの番号を hosts.ts の `MODULES` に書く |
| BatteryReader | 残量を1回読んで閉じる（`read`）、つないだまま受け取る（`follow`）。読むのは同時に1つだけ |
| BatteryLive | リアルタイム更新。アプリのホームとBatteryServiceが同じ接続を共用 |
| BatteryService | アプリを閉じている間のリアルタイム更新と、残量の通知。設定したときだけ |
| BatteryLabel | 左右の判定 |
| BatteryState | 残量の判断（ゆれ、0%、古い値、グラフ）。Android非依存でテストしやすい |
| BatteryStore | 端末内の保存（SharedPreferences `aerogu_battery`） |
| FirstRead | 接続した瞬間の読み取り。`ConnectReceiver` から |
| BatteryJob | 決めた間隔と、接続後の読み取り。15分より短い間隔は、1回ずつの予約をつなぐ |
| BatteryWidget | 7種のウィジェット、ボタン、絵の差し替え |
| WidgetFace | ウィジェットの絵。色は `FacePalette`、配置は `FaceKind` |
| `WidgetLook`、`AppIcon` | ウィジェットの背景の設定と、アイコンの切り替え。画面側は `studio/src/look.ts` |
| StudioLink | StudioのRPC特性との送受信。動作中はウィジェットが読みに行かない |
| UsbLink | USBシリアル（CDC ACM）のバイト送受信だけ |
| Flasher | USBドライブへの書き込み（予備の経路） |
| Uf2 | UF2の検査 |
| Github | `api.github.com` への通信、FWの取得とSHA-256の確認 |
| TokenVault | トークンの暗号化保存 |

## TypeScript（`studio/src/`）

| ファイル | 役目 |
|---|---|
| app.ts | 全画面と、反映・書き込みの流れ |
| app.css | 見た目。色はCSS変数、`data-theme` で明暗 |
| flow.ts | GitHubの手順（探す、読む、コミット、ビルド待ち、FW） |
| model.ts | `Project`。ソースから設定を読み、該当箇所だけ書き換える |
| dts.ts | devicetreeの解析と部分的な書き換え |
| keymap.ts | 割り当ての解釈、キー名と数値の変換 |
| picker.ts | 割り当ての選択肢と、日本語の説明 |
| live.ts | 試し打ち（本体のメモリだけ） |
| guard.ts | キーボードへ送ってよい命令の許可リスト |
| bootloader.ts | 書き込みモード、版の読み取り、ペアリング |
| diagnostics.ts | 異常の記録、本体の情報、キーの回数。読むだけ |
| firmware.ts | UF2の解析、左右の判定、シリアル書き込み（`serialDfu`） |
| usb.ts / ble.ts / wire.ts | 通信の下回り |
| constants.json | キー名と数値の表 |

## 橋渡し

`AeroguApp.call(id, kind, json)` の結果は `window.__aeroguApp(id, result)` で返る。`kind`: `battery` `github` `download` `image` `pickFile` `usbList` `usbTouch` `usbOpen` `usbWrite` `usbRead` `usbClose` `flash`。

`AeroguBle` は `connect` `write` `close`。結果は `window.__aeroguBle(event, payload)`、`event` は `open` `data` `written` `closed`。

ほかに `info` `select` `save` `setTheme` `setToken` `openUrl` `openBluetooth` `addWidget` `askPermission` `setWidgetTime` `copy` `keepAwake` `stopDrive`。

## 端末に保存するもの

キーボードごと（名前の末尾にアドレス）: `target`（リポジトリとキーマップの場所）、`project`（読み込んだファイルと編集中の内容）、`work`（途中の反映。TypeScriptでは `job`）、`versions`（左右の版）、`widget`、`log`（グラフ）。共通: `device_address` `device_name` `slots` `theme`。

古い版の保存内容を読めなくする変更はしない。形を変えるなら、古い形も読めるようにする。

## 変えるときに対で直すもの

| 変えるもの | 一緒に直す場所 |
|---|---|
| 橋渡しの関数 | StudioActivity の `Bridge`、app.ts の `NativeApp`、tools/e2e/ui.py の模擬 |
| ウィジェットの大きさ | BatteryWidget の `SIZES`、WidgetFace の `FaceKind`、`res/xml`、`res/layout/preview_*`、app.ts の `WIDGETS`、AndroidManifest、strings |
| 画面の地の色 | app.css の `--ground`、BundledWeb の `ground()` |
| キーボードへの命令 | bootloader.ts か live.ts、guard.ts の許可リスト、そのテスト |
