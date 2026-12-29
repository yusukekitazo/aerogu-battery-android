# 直し方と公開

## 手順

1. `main` からブランチを作る。
2. 先に、不具合を再現するテストを書く。残量なら `BatteryStateTest.kt`、GitHubやFWなら `studio/test/`。
3. 直して、手元で確かめる（下の「テスト」）。
4. 公開するなら `app/build.gradle.kts` の **`versionCode` を1つ増やし、`versionName` も上げる**。
5. ブランチをpushし、Actionsの「Build APK」が通るのを待つ。
6. 見た目やウィジェットを変えたら、エミュレーターで見る。
7. `main` に入れてpushする。署名済みAPKが自動でReleasesに出る。同じ `versionName` が公開済みなら、何も出さずに終わる。
8. 署名を確かめ、本人にAPKのリンクを渡す: `https://github.com/yusukekitazo/aerogu-battery-android/releases/download/v<版>/aerogu-studio-<版>.apk`
9. `docs/KNOWN_ISSUES.md` を更新する。

署名の証明書は必ず次のもの。違えば配らない。

```
SHA-256 18bee044d853703a65abe041ce2d0aa920a6a860c9a505350962fdc98f5ad013
```

Actionsの `release` のログ（`Signer #1 certificate SHA-256 digest`）に出る。

## テスト

```bash
# 画面とロジック（Node 22）。app/src/main/assets/ui を作るので、Androidのビルドより先に行う
cd studio && npm ci && npm run typecheck && npm test && npm run build

# Android（JDK 17、Android SDK 35）。SDKがなければ、ブランチをpushしてActionsに任せる
./gradlew testDebugUnitTest lintDebug assembleDebug

# 画面を通しで動かす。スマホ、GitHub、キーボード、ブートローダーは模擬（Chrome、Playwright）
AEROGU_FW=<本物の.uf2が4つ入ったフォルダ> bash tools/e2e/run.sh
```

`AEROGU_FW` には、キーボードのリポジトリの `firmware/` か、ビルド結果の `firmware` を展開したものを使う。画像は `tools/e2e/out/` に出る。`ui6.py` は失敗したときの動きの検査で、`FAIL` が出たら直す。最後に `ALL DONE` と出ても、各行の内容と画像は目で見る。

`picker.ts` の選択肢を増やしたら、全部をマクロに入れたキーマップを `Project` で作り、本物のFWをビルドして確かめる。

### Mac と Windows

`desktop/test/run.sh` と、Actionsの「Mac and Windows」。版は `desktop/package.json` の `version`。確かめ方と配り方は [PORTING.md](PORTING.md)。`main` にpushすると、`desktop-v<版>` のお試し版としてReleasesに出る。同じ版が公開済みなら何も出さない。

Macの検査が始まらないまま15分で打ち切られるとき（"not acquired by Runner"）は、GitHubのその種類のMacが混んでいる。`.github/workflows/desktop.yml` の `macos-26` を、ほかの種類に替えて枝で試す。2026-12-29は、macos-15が何度やり直しても始まらず、macos-26はすぐ動いた。macos-14はもう使えない。

### エミュレーター

`emu-check` ブランチにpushすると、Actionsの「Emulator check」がAndroid 15で、アプリの画面と全ウィジェットを撮る。`emu-check` にだけ `.github/emu.sh` `.github/seed.json` `.github/workflows/emu.yml` があり、`main` には入れない。控えは `tools/emulator/`。

1. 試すブランチを `emu-check` に取り込み、上の3ファイルが残っていることを確かめてpushする。
2. 画像はログに `IMG 名前 base64` で出る。`tools/emulator/fetch.sh` が取り出し方の例（中のパスは自分の環境に直す）。

エミュレーターでは、Bluetooth、USB、Samsungのホーム画面は確かめられない。そこは実機で本人に見てもらう。

## 本人への頼み方

確認は1段ずつ、1〜2個まで。「どの画面で、何を押し、何が出たら成功か」を書く。結果は画面の画像でもらう。

## 不具合の当たりのつけ方

| 症状 | 見る場所 |
|---|---|
| 残量が変、`--` のまま | BatteryState、BatteryReader。先にBluetoothの接続と、画面の「○○に読んだ値です」の時刻 |
| 左右が逆、「1」「2」と出る | BatteryLabel。FW側の説明（0x2901） |
| ウィジェットが更新されない | BatteryJob、「リアルタイム」ならBatteryServiceとBatteryLive。Samsungの電池の制限（アプリを「制限なし」に） |
| ウィジェットの文字切れ、重なり | WidgetFace の `FaceKind.of` |
| 版が「最新」にならない | app.ts の `readVersion` `isLatest`、bootloader.ts の `commitOf` `builtFrom` |
| GitHubが読めない | トークンの期限と権限、flow.ts のエラー文 |
| 書き込みモードにならない | app.ts の `askBootloader`、bootloader.ts。FWにdevtoolがあるか |
| 書き込みが止まる | firmware.ts の `serialDfu`、UsbLink。データ通信できるケーブルか。予備はUSBドライブ |
| 試し打ちできない | live.ts、guard.ts、StudioLink |
| キーマップの書き換えが変 | model.ts、dts.ts。そのキーマップを `studio/test/boards/` に足して再現する |

## キーボードを増やすとき

アプリの変更は不要なつもりで作ってある。リポジトリは名前から自動で選び、選べなければ本人が選ぶ。うまく読めなければ、そのファイルを `studio/test/boards/<名前>/` に入れてテストを足し、`model.ts` を直す。

## 署名鍵

- GitHubのSecret `ANDROID_SIGNING` にあり、GitHubから取り出すことはできない。控えは本人が持つ
- 中身は base64 にした `{"keystore": <PKCS12のbase64>, "password": …, "alias": …}`
- 作り直さない。鍵が見つからないビルドは失敗させる。別の鍵で配らない

## 今後こわれやすい所

- GitHub Actionsの部品の版（`actions/*@v…`）の廃止
- 新しいAndroidでの、ウィジェット、Bluetooth、USBの制限
- ビルド結果の保存期限。切れた版は、GitHubでビルドし直す
- cormoranのモジュールの更新で、`cormoran__devtool` `zmk__device_info` `cormoran_ble` の番号や形が変わること
