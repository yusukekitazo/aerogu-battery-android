# このリポジトリで作業するAIへ

aerogu Studio（ZMK分割キーボード用のAndroidアプリ）。使う人はykita本人。PCなし、Galaxy Z Foldで使う。返事は日本語で短く、結論から。

最初に読む: [docs/SPEC.md](docs/SPEC.md)（仕様）→ [docs/MAINTENANCE.md](docs/MAINTENANCE.md)（直し方と公開）→ [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md)（未解決と失敗の記録）。コードの地図は [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 守ること

1. **FW、キーマップ、conf（`yusukekitazo/zmk-keyboard-aerogu34`）は、本人の許可なく変えない。** このアプリの修正で触るのは、このリポジトリだけ。
2. **ペアリング解除、BTプロファイルのクリア、設定リセットをさせない。** 例外は、本人が頼んだ「ペアリングをすべて消す」（一覧と確認画面を通ったときだけ）。
3. **`settings_reset.uf2` と `aerogu34_right_prospector.uf2` を選ばせない、自動で選ばない。** 右手は `aerogu34_right.uf2`。
4. `&bootloader` と `&studio_unlock` のキーの位置を変えない。BLE経由のFW書き込みは作らない。
5. `applicationId`（`jp.aerogu.battery`）と署名鍵を変えない。変えると上書き更新ができず、設定も消える。
6. 署名鍵、パスワード、GitHubトークンを、コード、ログ、チャット、画面のJavaScriptに出さない。
7. `studio/src/guard.ts` の許可リストを、理由なく広げない。フラッシュへ保存する命令は通さない。
8. 確かめていないことを「確認済み」「正常版」と書かない。「テスト」「エミュレーター」「実機」のどれで見たかを分けて伝える。
9. 本人の操作は最小限に。一度の操作で最後まで自動で進む形を保つ。
10. 同じ失敗を繰り返さない。直したら `docs/KNOWN_ISSUES.md` に書き足す。本人の画像で指摘された箇所は、同じ画面で消えたことを見てから完成と言う。
