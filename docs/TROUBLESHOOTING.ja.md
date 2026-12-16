# トラブルシューティング・課題解決ログ（MotoGauge）

本ドキュメントは、**MotoGauge（React + TypeScript + Capacitor / Android）** の開発・エミュレータ実機検証・Google Play 公開準備の過程で実際に直面した技術課題と、**「原因特定 → 解決策 → 検証・再発防止」** の対応記録をまとめたものです。

> Webブラウザ検証やユニットテストだけでは検出できなかった **Android実機・ネイティブSQLite・Scoped Storage・AdMob・OSロケール固有の課題** を、エミュレータ実機検証と **Maestro E2E自動テスト** を組み合わせて一つずつ特定・解消しました。

---

## 目次

1. [【重大・データ消失】Android SQLite の `INSERT OR REPLACE` による `ON DELETE CASCADE` 連鎖削除](#1-重大データ消失android-sqlite-の-insert-or-replace-による-on-delete-cascade-連鎖削除)
2. [【起動クラッシュ】Android実機での AdMob SDK `APPLICATION_ID` 未設定例外](#2-起動クラッシュandroid実機での-admob-sdk-application_id-未設定例外)
3. [【Android 11+ Scoped Storage】ストレージ権限ゼロでのバックアップ可視化と既定フォルダ読み込み](#3-android-11-scoped-storageストレージ権限ゼロでのバックアップ可視化と既定フォルダ読み込み)
4. [【Google Play 審査・Data Safety 整合】GPS・外部位置APIの撤去とv1下位互換維持](#4-google-play-審査data-safety-整合gps外部位置apiの撤去とv1下位互換維持)
5. [【実機UI崩れ】ネイティブ AdMob バナーによるモーダル保存ボタン隠れ・5タブ文字切れ](#5-実機ui崩れネイティブ-admob-バナーによるモーダル保存ボタン隠れ5タブ文字切れ)
6. [【OS固有UI】`<input type="date">` のOS言語依存・見切れ問題と多言語カスタムカレンダー自作](#6-os固有uiinput-typedate-のos言語依存見切れ問題と多言語カスタムカレンダー自作)
7. [【WebView操作感】Android 12+ Stretch Overscroll によるヘッダー・フッター伸縮と戻るボタン制御](#7-webview操作感android-12-stretch-overscroll-によるヘッダーフッター伸縮と戻るボタン制御)
8. [【ドメインロジック】UTC混用による9時間ズレ・部分給油の期間境界分断・2列フォーム縦ズレ](#8-ドメインロジックutc混用による9時間ズレ部分給油の期間境界分断2列フォーム縦ズレ)
9. [【開発・検証基盤】エミュレータ環境構築と Vitest × Maestro の2層自動テスト体制](#9-開発検証基盤エミュレータ環境構築と-vitest--maestro-の2層自動テスト体制)

---

## 1. 【重大・データ消失】Android SQLite の `INSERT OR REPLACE` による `ON DELETE CASCADE` 連鎖削除

- **発生事象:**  
  Androidエミュレータ実機で給油記録を保存し、アプリを完全終了して再起動すると、**車両の総走行距離（`odometer_km`）は保存されているのに給油履歴が0件に初期化される**という致命的な不具合が発覚しました（Web版はIndexedDB動作のため再現せず）。
- **原因調査:**  
  1. `adb logcat` と `src/db/storage.ts`・`src/App.tsx` の保存順序を追跡。
  2. 給油保存フローが `saveFuelLog(log)` → `handleUpdateOdometer()` → `saveVehicle(updatedVehicle)` の順に実行されていた。
  3. スキーマで `PRAGMA foreign_keys = ON` と `ON DELETE CASCADE` を有効化していた一方、`saveVehicle()` が **`INSERT OR REPLACE INTO vehicles`** を使用していた。
  4. SQLiteでは `INSERT OR REPLACE` が内部的に **`DELETE` 後に `INSERT`** として動作するため、走行距離更新のたびに親テーブル `vehicles` の行が一瞬削除され、子テーブル（`fuel_logs` / `maintenance_items` / `maintenance_logs`）が連鎖削除されていたことが判明。
- **解決策:**  
  - `src/db/storage.ts` の全5テーブル（`vehicles`, `maintenance_items`, `maintenance_logs`, `fuel_logs`, `app_meta`）の保存クエリを、行削除を伴わない SQLite 標準 UPSERT（**`INSERT INTO ... ON CONFLICT(...) DO UPDATE SET ...`**）へ全面置換。
- **検証・再発防止:**  
  - ユニットテスト（`src/tests/sqlitePersistence.test.ts`）に「コード内の `INSERT OR REPLACE` 残存ゼロ検証」および「外部キー CASCADE シミュレーションテスト」を追加。
  - Maestro Android E2E テスト（`.maestro/04-persistence-force-stop.yaml`）を作成し、給油・ツアー記録保存後に **`stopApp`（強制終了）→ `launchApp`（コールド再起動）** を自動実行して SQLite からの完全復元を実機検証。

---

## 2. 【起動クラッシュ】Android実機での AdMob SDK `APPLICATION_ID` 未設定例外

- **発生事象:**  
  GradleビルドおよびAPKインストールは成功したものの、エミュレータでアプリ起動直後に即時クラッシュ。
- **原因調査:**  
  - `adb logcat -s AndroidRuntime:E` を確認したところ、`MobileAdsInitProvider` 初期化時に `java.lang.IllegalStateException: Missing application ID` が発生していた。
  - `@capacitor-community/admob` 導入後、`AndroidManifest.xml` に必須のメタデータ定義が抜けていた。
- **解決策:**  
  - `android/app/src/main/res/values/strings.xml` に Google 公式テスト用 App ID（`admob_app_id`）を分離定義し、`AndroidManifest.xml` の `<application>` 内に `com.google.android.gms.ads.APPLICATION_ID` を参照設定。
  - 本番リリース時は `strings.xml` の1行を差し替えるだけで切り替え可能な構成に整理。
- **検証:**  
  - コールドスタート（約1.2秒）および Google 公式テストバナー（`Test Ad`）の実機表示をログとスクリーンショットで確認。

---

## 3. 【Android 11+ Scoped Storage】ストレージ権限ゼロでのバックアップ可視化と既定フォルダ読み込み

- **発生事象:**  
  1. 初期実装では Android 11+ の権限エラー回避のため `Directory.Cache` に JSON を書き出して共有シート（`@capacitor/share`）のみ表示していたが、ユーザーが共有シートを閉じると **Android「ファイル」アプリから保存ファイルを見つけられない** というUX課題が発生。
  2. さらに「復元時にも既定フォルダをすぐ開きたい」という実用要件があった。
- **原因調査:**  
  - `Directory.Cache` はアプリ専用非公開ディレクトリであり、ユーザー向けファイルマネージャーから閲覧不可。
  - 一方、`WRITE_EXTERNAL_STORAGE` 等のレガシー権限宣言は Android 11+ では非推奨かつ Google Play 審査リスクが高い。
- **解決策:**  
  - Capacitor 用の軽量ネイティブ Java プラグイン **`BackupFolderPlugin.java`** を自作（`MainActivity.java` に登録）。
  - **書き出し:** Android 10+ 公式 API **`MediaStore.Downloads`** を用い、ストレージ権限を一切要求せずに **`Download/MotoGauge/motogauge-backup-YYYY-MM-DD.json`** へ直接保存（同日ファイルは重複 `(1)` を作らずクリーンに上書き）。あわせて共有シートも開き、他アプリ送信と端末保存を両立。
  - **読み込み:** Android SAF の `Intent.ACTION_OPEN_DOCUMENT` に **`DocumentsContract.EXTRA_INITIAL_URI`**（`primary:Download/MotoGauge`）を指定し、「バックアップから復元」押下時に既定フォルダを直接開くよう実装。
- **検証:**  
  - API 37 エミュレータ実機で権限ダイアログ0件のまま `/sdcard/Download/MotoGauge/motogauge-backup-2026-12-17.json` の実体生成を確認。
  - 復元ボタン押下時にファイル選択画面が `Download > MotoGauge` を直接開くことを Maestro スクリーンショットで確認。

---

## 4. 【Google Play 審査・Data Safety 整合】GPS・外部位置APIの撤去とv1下位互換維持

- **発生事象:**  
  - 初期プロトタイプに含まれていた「現在地からスタンド取得」機能が `navigator.geolocation` および外部 OpenStreetMap API（Overpass / Nominatim）を呼び出しており、**「位置情報非収集・サーバー/外部API通信ゼロ」** のプライバシーポリシーおよび Play Console Data Safety 申告と矛盾していた。
- **解決策:**  
  - `locationService.ts`、GPSボタン、外部地図リンク、`AndroidManifest.xml` の `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION` 権限宣言を完全撤去。
  - 既存ユーザーのデータ互換性を壊さないため、`FuelLog` の `latitude?` / `longitude?` 型定義と v1 バックアップJSONパーサーはオプショナルのまま保持し、新規記録は `null` 保存へ統一。
- **検証:**  
  - ソース全体・マニフェストの正規表現スキャンで位置API/権限参照 **0件** を確認。
  - 座標入り旧v1バックアップJSONの正常復元テスト（`src/tests/playReleasePatches.test.ts`）を追加・通過。

---

## 5. 【実機UI崩れ】ネイティブ AdMob バナーによるモーダル保存ボタン隠れ・5タブ文字切れ

- **発生事象:**  
  1. エミュレータ実機で Google AdMob 適応型バナー（高さ約 60dp）が表示されると、CSS側の予約高さ（`48px`）を超過し、ボトム5タブのラベル下部がわずかに見切れた。
  2. さらにネイティブ `AdView` は WebView の最前面レイヤーに描画されるため、CSS `z-index` に関係なく **車両登録ドロワー下部の「キャンセル / 保存」ボタンが広告バナーの裏に完全に隠れる** 問題が発生。
- **解決策:**  
  - `--banner-height` を `48px` → `64px` に見直し、適応型バナー（60dp）と5タブ間のクリアランスを確保。
  - 全ドロワー（`.drawer-overlay`）・全モーダル（`.modal-overlay` / `.modal-card-sticky`）の下部パディングに `calc(var(--banner-height) + env(safe-area-inset-bottom, 0px))` を一括適用し、いかなる画面でもCTAボタンが広告と重ならないレイアウトへ修正。
- **検証:**  
  - エミュレータ上で車両登録ドロワーを開き、「キャンセル / 保存」フッターが実AdMobテストバナーの直上に綺麗に収まることを目視・スクリーンショット検証。

---

## 6. 【OS固有UI】`<input type="date">` のOS言語依存・見切れ問題と多言語カスタムカレンダー自作

- **発生事象:**  
  - アプリ内言語を「日本語」へ切り替えても、標準 `<input type="date">` が Android OS のネイティブ `DatePickerDialog` を呼び出すため、英語設定端末ではカレンダーが英語表示（`Thu, Dec 17` / `CLEAR / CANCEL / SET`）になり、さらに2列フォーム内で `12/17/20` のように年末尾2桁が見切れていた。
- **解決策:**  
  - 共通コンポーネント `src/components/DateInput.tsx` を、外部ライブラリ依存ゼロの **React Portal 製カスタムカレンダーモーダル** に刷新。
  - アプリ内設定言語（`ko / ja / en`）に100%追従するヘッダー・年ドロップダウン・月切替・曜日・フッターボタンを実装し、入力欄は `YYYY-MM-DD` 等幅表記で視認性を確保。
  - `useAccessibleModal` 経由で Android 戻るボタンにも連携（カレンダーだけ先に閉じる）。
- **検証:**  
  - 英語OSエミュレータ上でアプリ言語を日本語にした際、`クリア / 今日 / キャンセル` および `2026年12月` が正しく表示されることを Maestro で自動検証。

---

## 7. 【WebView操作感】Android 12+ Stretch Overscroll によるヘッダー・フッター伸縮と戻るボタン制御

- **発生事象:**  
  1. Android 12+ の標準機能である `Stretch Overscroll` が WebView 全体に作用し、画面端以上にスクロールすると固定ヘッダーと下部5タブバーまでゴムのように伸縮して見えた。
  2. `@capacitor/app` 未導入状態では、Android のジェスチャー戻る操作でモーダルが閉じずアプリ自体が突然終了するリスクがあった。
- **解決策:**  
  - `MainActivity.java` にて `bridge.getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER)` を設定し、CSS `html, body` に `overscroll-behavior-y: none` を併用して固定バーの伸縮を完全防止。
  - `@capacitor/app` を正式導入し、中央 LIFO スタック（`src/utils/backButtonStack.ts`）で **①最前面オーバーレイ閉じる（未保存確認あり） → ②他タブからホーム復帰（全面広告絶対禁止） → ③ホームで `App.exitApp()`** の優先順位を実装。

---

## 8. 【ドメインロジック】UTC混用による9時間ズレ・部分給油の期間境界分断・2列フォーム縦ズレ

- **UTC混用バグ:**  
  - バックアップ時刻表示・出力ファイル名・AdMob日次上限リセットの一部が `toISOString()`（UTC）基準になっており、JST/KST 環境で9時間ズレ・日付跨ぎ不整合が発生。
  - **対策:** `src/utils/dateTimeUtils.ts` に `Intl.DateTimeFormat` ベースのローカル日時フォーマッタを集約。JSON内部の `exportedAt` はタイムゾーン移動耐性のため ISO UTC を維持しつつ、表示・ファイル名・日次上限リセットはすべてローカル基準へ統一。
- **部分給油フィルタ境界の燃費歪み:**  
  - 期間フィルタ（例: 直近1ヶ月）を先に適用すると、期間境界を跨ぐ部分給油チェーンが分断され実燃費が歪む課題を設計段階で特定。
  - **対策:** 必ず **対象車両の全給油履歴から先に実燃費（km/L）を算出して各レコードへ帰属させた後**、画面フィルタおよび区間統計（「選択条件基準」バッジ付き）を算出する2段階パイプラインを実装。
- **2列フォーム縦ズレ:**  
  - `.form-row-2` の `align-items: end` により、片側カラムに「前回単価」チップやエラー文言が出ると隣カラムの入力欄全体が下へ押し下げられていたため、`align-items: start` へ統一修正。

---

## 9. 【開発・検証基盤】エミュレータ環境構築と Vitest × Maestro の2層自動テスト体制

- **背景:**  
  - 個人開発であっても、Webだけでは検出できない Android ネイティブ不具合（SQLite CASCADE、AdMobクラッシュ、バナー被り、戻るボタン等）を継続的に防ぐ仕組みが必要だった。
- **構築した検証基盤:**  
  1. **高速ロジック・回帰層（Vitest — 10ファイル / 68テスト、実行約0.9秒）:** 燃費計算・整備D-Day計算・SQLite UPSERT安全性・広告上限/クールダウン・v1バックアップ互換性・レスポンシブCSS制約を常時自動検証。
  2. **Android実機E2E層（Maestro 2.14.0 + MCP連携 — 4フロー、実行約1分）:** Capacitor WebView の `id` 属性を活用した言語非依存セレクタで、5タブ遷移・戻る操作・多言語切替・共有シート・**アプリ強制終了後のSQLite永続化** をエミュレータ実機上で自動実行。
  - **Maestroテスト自体の落とし穴への対処:** 初回実行時、`scrollUntilVisible` が下部固定ナビ/AdMobバナーの裏側でスクロール停止し誤タップ（バナー起動）を起こしたため、全フローに `centerElement: true` を導入して画面中央配置後にタップするよう安定化。
