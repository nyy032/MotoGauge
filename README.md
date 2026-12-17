<div align="center">
  <img src="./public/assets/app-icon-512.png" alt="MotoGauge App Icon" width="110" />
  <h1>MotoGauge（モトゲージ / 모토게이지）</h1>
  <p><strong>サーバー維持費0円・完全オフライン動作のバイク＆自動車 整備周期(D-Day)・実燃費トラッカー</strong></p>
  <p>Zero-Server-Cost, Offline-First Motorcycle &amp; Car Maintenance &amp; Fuel Economy Tracker (Android / Web)</p>

  <p>
    <img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black" alt="React 18" />
    <img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Capacitor-6-119EFF?logo=capacitor&logoColor=white" alt="Capacitor 6" />
    <img src="https://img.shields.io/badge/Android-SQLite%20%2B%20Scoped%20Storage-3DDC84?logo=android&logoColor=black" alt="Android" />
    <img src="https://img.shields.io/badge/Vitest-68%20Passed-6E9F18?logo=vitest&logoColor=white" alt="Vitest 68 Passed" />
    <img src="https://img.shields.io/badge/Maestro%20E2E-4%20Android%20Flows-000000" alt="Maestro E2E" />
  </p>

  <p>
    <a href="https://motogauge.vercel.app">Webプレビュー</a> •
    <a href="./docs/TROUBLESHOOTING.ja.md"><strong>トラブルシューティング記録（日本語）</strong></a> •
    <a href="#主な機能">主な機能</a> •
    <a href="#技術的なこだわり設計判断">技術的なこだわり</a> •
    <a href="#テスト品質保証">テスト・品質保証</a> •
    <a href="#セットアップ実行方法">実行方法</a>
  </p>
</div>

---

## プロジェクト概要

**MotoGauge** は、バイク（二輪車）・自動車の消耗品交換サイクル（走行距離 / 経過月数 / 車検・保険満了日）と、**部分給油が混在しても正確に実燃費を算出できる給油履歴**を、会員登録や外部サーバーなしで端末内に完結管理できるクロスプラットフォームアプリです（Android ネイティブアプリ優先・Web対応）。

### 開発の背景と設計方針
- **サーバー維持費 0 円・完全オフラインファースト:** ユーザーデータはすべて端末内（Android は `@capacitor-community/sqlite`、Web は IndexedDB）に永続保存。ログイン不要・位置情報権限ゼロ・外部トラッキングゼロで、地下駐車場や山間部のツーリング先でも遅延なく動作します。
- **3言語（日本語 / 韓国語 / 英語）＆通貨・単位独立対応:** 端末言語の自動判定に加え、アプリ内から言語・通貨（`JPY` / `KRW` / `USD`）・単位系（`km・L` / `mi・gal`）を即時切り替え可能です。
- **フォルダブル端末＆屋外視認性対応（Material Design 3）:** 画面幅 `600dp` を境界にボトム5タブ（スマホ・折りたたみ時）と左サイドレール＋24dpヒンジ回避2カラム（フォルダブル展開時・タブレット）を自動切替。夜間向けの **ダークメーター** と屋外・給油所向けの **高コントラスト デイライト** の2テーマを備えています。

---

## 実機スクリーンショット（Galaxy Z Fold 5）

実機（Samsung Galaxy Z Fold 5）の折りたたみカバー画面・展開画面の両方で検証した画面例です。  
実機検証で検出した改善課題は [Milestone: v1.1 - Galaxy Z Fold 5 実機QA改善](https://github.com/nyy032/MotoGauge/milestone/1)（Issues `#1`〜`#11`）でトラッキングしています。

| 折りたたみ・メーター | 折りたたみ・ツアー | カスタム多言語カレンダー | 展開・ガレージ |
| :---: | :---: | :---: | :---: |
| <img src="./docs/screenshots/fold5/0001.jpg" width="160" alt="Folded Cockpit" /> | <img src="./docs/screenshots/fold5/0018.jpg" width="160" alt="Folded Tours" /> | <img src="./docs/screenshots/fold5/0022.jpg" width="160" alt="Custom Localized Calendar" /> | <img src="./docs/screenshots/fold5/0010.jpg" width="220" alt="Unfolded Garage" /> |

---

## 主な機能

1. **ガレージ管理 ＆ 消耗品プリセットエンジン (`presets.json`)**
   - バイク優先の車両登録（走行距離・購入日・車検/保険満了日・タンク容量・年式・排気量・端末内圧縮写真）。
   - 登録直後に車種別プリセット（エンジンオイル、チェーン清掃/交換、タイヤ、ブレーキパッド、車検・保険等）を一括初期設定でき、「不明 / 対象外」項目は非表示にして後から復元可能。
2. **メーターホーム ＆ 3段階 D-Day / 残距離ゲージ**
   - 残距離（km）と残日数（D-Day）の両軸から状態を自動判定（正常 / 間近 80%到達 / 交換推奨）。
   - **ワンタップ交換完了**で現在走行距離・ローカル日付で自動リセットし、履歴保存＆Undoトーストを提供。
3. **満タン強制なしの給油・実燃費エンジン**
   - 途中に**部分給油（Partial Fill）**が何度挟まっても、次の満タン給油までの給油量と区間走行距離を合算して正確な実燃費（km/L）を算出。
   - 1回ごとの燃費 vs 全体平均グラフ、平均リッター単価、タンク容量×実燃費による推定航続距離を表示。
4. **ツアー記録専用タブ ＆ クライアントサイド検索・フィルタ**
   - スキーマ `v1` の下位互換を維持したまま、整備履歴とツアー記録を別タブへ論理分離。
   - 期間フィルタ（全期間 / 1・3・6・12ヶ月）、給油タイプ、年月グループ表示、NFKC正規化検索（日本語IME対応）を搭載。
5. **ローカル通知 ＆ 権限ゼロ JSON バックアップ / 復元**
   - Android ローカル通知（`@capacitor/local-notifications`）による車検・保険・月周期項目の D-7 / D-1 通知予約（削除・復元・設定変更時のゴースト通知防止リシンク付き）。
   - 独自ネイティブプラグインにより、ストレージ権限なしで **`Download/MotoGauge/`** へJSONファイルを直接保存＆同フォルダを初期表示して復元可能（Google Drive AppData 連携もオプション対応）。

---

## 技術的なこだわり・設計判断

実際の開発・Androidエミュレータ実機検証で直面した課題と解決プロセスの詳細は **[トラブルシューティング・課題解決ログ（日本語）](./docs/TROUBLESHOOTING.ja.md)** にまとめています。

| 領域 | 課題とアプローチ | 実装ファイル |
| :--- | :--- | :--- |
| **SQLite データ整合性** | `PRAGMA foreign_keys = ON` 下で `INSERT OR REPLACE` が `DELETE + INSERT` を実行し、`ON DELETE CASCADE` で子テーブル（給油・整備履歴）が消失する実機限定バグを特定。全5テーブルを `ON CONFLICT DO UPDATE`（UPSERT）へ移行し、強制終了E2Eで再発防止。 | [`src/db/storage.ts`](./src/db/storage.ts) |
| **Android 11+ Scoped Storage** | `Directory.Cache` 出力のみでは「ファイル」アプリから確認できない問題を解消するため、`MediaStore.Downloads` と `ACTION_OPEN_DOCUMENT`（`EXTRA_INITIAL_URI`）を用いた権限ゼロのネイティブ Java プラグインを自作。 | [`BackupFolderPlugin.java`](./android/app/src/main/java/com/motogauge/app/BackupFolderPlugin.java) |
| **OS非依存カスタムカレンダー** | Android標準 `<input type="date">` のOSロケール依存・見切れ問題を解消するため、3言語対応・テーマ連動・戻るボタン連携のポータルカレンダーを依存ゼロで自作。 | [`src/components/DateInput.tsx`](./src/components/DateInput.tsx) |
| **ネイティブ操作感の最適化** | Android 12+ の WebView `Stretch Overscroll` 無効化、AdMob 適応型バナー（60dp）被り回避の安全余白設計、中央 LIFO スタックによるハードウェア戻るボタン優先順位制御を実装。 | [`MainActivity.java`](./android/app/src/main/java/com/motogauge/app/MainActivity.java)<br>[`backButtonStack.ts`](./src/utils/backButtonStack.ts) |
| **Play 審査・広告ポリシー設計** | 位置情報API/権限を完全撤去しつつ旧v1バックアップ互換を維持。全面広告は日次上限（ローカル0時リセット）・5分クールダウン・設定遷移時/戻る操作時の表示禁止を厳格に実装。 | [`src/services/adMobService.ts`](./src/services/adMobService.ts) |

---

## テスト・品質保証

Web高速検証と Android 実機検証の **2層自動テスト体制** を構築しています。

### 1. ユニット・結合テスト（Vitest：`10ファイル / 68テスト 全件通過`）
- 燃費計算（部分給油＋満タン混在 10ケース）、整備周期・D-Day計算（10ケース）
- SQLite UPSERT / CASCADE 保護・多言語カレンダー検証（[`sqlitePersistence.test.ts`](./src/tests/sqlitePersistence.test.ts)）
- Google Play 審査対応（位置情報ゼロ・v1互換・戻る優先順位・広告上限ローカルリセット・Androidキャッシュ書き出し）

### 2. Android 実機 E2E テスト（Maestro：`4フロー 全件通過`）
- [`01-navigation-and-back.yaml`](./.maestro/01-navigation-and-back.yaml): 5タブ遷移 ＋ 設定遷移（全面広告なし） ＋ Android戻るボタンでのホーム復帰
- [`02-fuel-quick-odo.yaml`](./.maestro/02-fuel-quick-odo.yaml): 走行距離クイック調整 2×4 グリッド（`+100..+1 / -100..-1`）＋ GPSボタン非存在確認
- [`03-i18n-and-backup.yaml`](./.maestro/03-i18n-and-backup.yaml): 日本語・英語・韓国語の即時切替 ＋ Android共有シート起動・キャンセル耐性
- [`04-persistence-force-stop.yaml`](./.maestro/04-persistence-force-stop.yaml): 給油・ツアー記録保存 → **`stopApp`（強制終了）→ `launchApp`（再起動）** → SQLite 永続化検証

---

## ディレクトリ構成

```text
MotoGauge/
├── docs/
│   └── TROUBLESHOOTING.ja.md      # 実機検証で解決した技術課題ログ（日本語）
├── .maestro/                      # Maestro Android E2E テストフロー（4種）
├── android/                       # Capacitor Android ネイティブプロジェクト
│   └── app/src/main/java/com/motogauge/app/
│       ├── MainActivity.java      # プラグイン登録 ＆ WebView Overscroll 制御
│       └── BackupFolderPlugin.java# 権限ゼロ MediaStore.Downloads / SAF プラグイン
├── public/assets/                 # アプリアイコン・ビジュアルアセット
├── src/
│   ├── components/                # メーター / ガレージ / 給油 / ツアー / 設定 / カスタム日付選択
│   ├── data/presets.json          # バイク・車 消耗品プリセット（日・韓・英）
│   ├── db/                        # schema.sql ＆ SQLite / IndexedDB 永続化エンジン
│   ├── engine/                    # 純粋計算エンジン（燃費・整備周期・コスト分析）
│   ├── hooks/                     # モーダルアクセシビリティ・戻るスタック連携
│   ├── i18n/locales/              # ja.json / ko.json / en.json
│   ├── services/                  # AdMob / バックアップ / ローカル通知 / レポート / Drive連携
│   ├── styles/app.css             # Material Design 3 ダーク＆デイライト適応スタイル
│   ├── tests/                     # Vitest 単体・回帰・リリース検証テストスイート
│   └── utils/                     # ローカル日時フォーマッタ / 単位変換 / 戻るスタック
└── capacitor.config.ts
```

---

## セットアップ・実行方法

```bash
# 1. 依存関係インストール
npm install

# 2. Web 開発サーバー起動
npm run dev

# 3. ユニット・結合テスト実行（68テスト）
npm test

# 4. 本番ビルド ＆ Android プロジェクト同期
npm run build
npx cap sync android

# 5. Android デバッグ APK ビルド（JDK 17+ / Android SDK 環境）
cd android
./gradlew assembleDebug    # Windows: .\gradlew.bat assembleDebug

# 6. Android エミュレータ / 実機での Maestro E2E テスト実行
maestro test .maestro
```

---

## 免責事項

本アプリに初期登録されている消耗品の交換周期および点検・車検目安は一般的な推奨参考値です。実際の整備・点検にあたっては、必ず各メーカーの公式取扱説明書を優先してください。
