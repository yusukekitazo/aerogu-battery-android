# ほかのキーボードで使う

aerogu Studioは、aerogu34に合わせて作り、確かめている。**ほかのキーボードの実機では、まだ確かめていない。** 下の条件は、アプリのコードから書いたもの。使うときは自己責任で、先に今のFW（`.uf2`）を手元に残しておく。

## 使えるもの

| したいこと | 必要なもの |
|---|---|
| 左右の電池残量とウィジェット | ZMKの分割キーボード。FWに電池の設定（下） |
| キー、コンボなどの変更 | 自分のGitHubに、FWをビルドできるリポジトリ |
| 反映前の試し打ち | FWにZMK Studio |
| FWの書き込み | nRF52840のボード（XIAO nRF52840、nice!nanoなど）とUSBケーブル |
| 診断、ペアリングの管理、自動の書き込みモードなど | cormoranさんのZMKと、追加の部品（下） |

Androidは12以上。MacはAppleシリコン、Windowsはx64のお試し版。

## 準備

### 1. GitHubのリポジトリ

- 自分のアカウントから見えて、書き込めること
- リポジトリの名前（または持ち主の名前）に `zmk` が入っていること。入っていないと一覧に出ない。`zmk-config-キーボード名` のようにする。キーボードのBluetoothの名前が入っていて、それが1つだけなら、自動で選ばれる
- キーマップは `config/名前.keymap`。設定は同じ `config/` の `.conf`
- GitHub Actionsでビルドできること。ワークフローの名前かファイル名に `build` が入っていて、結果の名前が `firmware`（ZMKの標準のまま）
- 左右の `.uf2` の名前に `left` と `right`（または `l` と `r`）が入っていること。キーマップを持つ側（親機）を自動で決められないときは、アプリで選ぶ

### 2. FWの設定

親機の `.conf` に書く。電池残量:

```
CONFIG_ZMK_SPLIT_BLE_CENTRAL_BATTERY_LEVEL_FETCHING=y
CONFIG_ZMK_SPLIT_BLE_CENTRAL_BATTERY_LEVEL_PROXY=y
```

試し打ち:

```
CONFIG_ZMK_STUDIO=y
CONFIG_ZMK_STUDIO_LOCKING=n
```

`CONFIG_ZMK_STUDIO_LOCKING=n` は、つないだ相手が鍵なしで設定を変えられるようにする。気になるなら入れず、`&studio_unlock` のキーで開ける。USBケーブルでも読むなら、`build.yaml` の親機に `snippet: studio-rpc-usb-uart` を足す。

### 3. 追加の部品（なくても使える）

標準のZMKではなく、[cormoranさんのZMK](https://github.com/cormoran/zmk)（独自のStudio通信に対応したもの）が要る。aerogu34の [`config/west.yml`](https://github.com/yusukekitazo/zmk-keyboard-aerogu34/blob/main/config/west.yml) に、動いている版の組み合わせがある。版は固定して使う。

| 機能 | 部品 | 設定 |
|---|---|---|
| 今のFWの版を読む | `zmk-feature-device-info` | `CONFIG_ZMK_DEVICE_INFO`、`..._STUDIO_RPC` |
| 固まった、落ちたの記録 | `zmk-feature-watchdog` | `CONFIG_ZMK_WATCHDOG`、`..._STUDIO_RPC`。反対の手にも `CONFIG_ZMK_WATCHDOG` と `CONFIG_ZMK_LOW_PRIORITY_THREAD_STACK_SIZE=4096` |
| 二重入力の診断 | `zmk-feature-kscan-diagnostics` | `CONFIG_ZMK_KSCAN_DIAGNOSTICS`、`..._STUDIO_RPC` |
| 親機を自動で書き込みモードにする | `zmk-module-devtool` | `CONFIG_ZMK_DEVTOOL`、`..._STUDIO_RPC` |
| ペアリングの管理 | `zmk-module-ble-management` | `CONFIG_ZMK_BLE_MANAGEMENT`、`..._STUDIO_RPC` |
| 押したキーが画面で選ばれる | `zmk-feature-input-stream` | `CONFIG_ZMK_INPUT_STREAM_FEATURE`、`..._STUDIO_RPC` |

部品を増やすとメモリも要る。aerogu34の [`aerogu34_right.conf`](https://github.com/yusukekitazo/zmk-keyboard-aerogu34/blob/main/config/aerogu34_right.conf) にある `STUDIO_RPC` の大きさの設定も合わせて見る。

## 使い始める

1. [Releases](https://github.com/yusukekitazo/aerogu-battery-android/releases) からアプリを入れる
2. スマホの設定で、キーボードとBluetoothでつなぐ
3. アプリを開き、キーボードを選ぶ。残量が出れば、ここまでは動いている
4. 「GitHubとつなぐ」で、案内のとおりにアクセスキーを作って貼る。権限は Contents（読み書き）と Actions（読むだけ）。キーは端末の中に暗号化して置かれる。人に見せない
5. リポジトリとキーマップを選ぶ
6. 最初は、キーを1つだけ変えて「反映する」。GitHubのビルドが成功することを見てから、書き込む

## 接続の使い分け

- 残量、試し打ち、診断は **Bluetooth**。スマホではケーブルを抜いておく
- FWの書き込みは **USBケーブル**

## 知っておくこと

- `settings_reset` のFWは、ペアリングが消えるので選べないようにしてある
- キーボードに合わないFWを書くと、入力できなくなることがある。リセットボタンを素早く2回押すと書き込みモードに入れるので、残しておいた `.uf2` を書き戻す
- トラックボールの画面は、aerogu34のセンサー（PAW3222）と部品に合わせてある。ほかのセンサーの設定は出ないことがある
- 接続先ごとの日本語配列などは、アプリがFWに部品を足す。ZMKの版によってはビルドに失敗する。失敗したときは、アプリが変更を自動で元に戻す
- 層の並びやキーの位置は、キーボードの定義から読む。うまく読めないと、画面の並びが実物と違うことがある

## ライセンス

AGPL-3.0。改造したものを配るときは、そのソースも公開する。改造版を配るときは、`applicationId` と署名鍵を自分のものにする。
