# フロントエンドの事前検証: UX プロトタイプ構成の例

フロントエンドの事前検証を構成する 1 つの実例を示す。唯一の正解ではなく、対象リポジトリのフレームワーク・ルーター・バンドラ・スタイル設計に合わせて調整し、より適した構成があれば別案を提案する。

## 狙いと道具の組み合わせ

人間にとって UI は最もわかりやすい判断材料の一つである。API を設計・実装する前に見た目と操作感だけを正規のフロントエンド上で組んで本人と合意できれば、実装段階になって UI を実装都合で変える必要がなくなる。合意済みの UI を変更せずに本番リリースへ載せられる状態を作るため、4 つの道具を組み合わせる。

- **Feature Toggle:** 未リリースの UI を本番ビルドから隠す。Feature Toggle 単体では何も検証しないため、プロトタイプビルド時だけ対象 feature のトグルを有効化し、本番ビルドでは無効にする役割に徹する。
- **presentational / container パターン:** 既存画面は新機能を差し込むスロットだけを持ち、新機能側で見た目 (presentational) とデータ取得 (container) を分ける。新機能の container だけをハードコードの仮実装にすることで、API 仕様を決めずに UI を固定できる。既存画面のデータは正規の API クライアントと msw を通して流す。バックエンド API が完成したら仮実装の container だけを差し替え、レビュー済みの presentational コンポーネントと props は変えずに維持する。
- **msw (Service Worker なし):** 既存のバックエンド API をモックする。本人に渡すページの表示環境では Service Worker が登録できないことがあるため、window 内の `fetch` を直接インターセプトする方式を推奨する。
- **ビルドパイプライン拡張と dev-process-kit (dpk) ページ生成:** 正規のフロントエンドをプロトタイプ専用モードでビルドし、マニフェストから生成した dpk プロトタイプページの隣へ配置する。dpk の各画面は same-origin の `iframe` でビルド済みアプリを表示する。

## ビルドモードと不変条件

プロトタイプビルドは、対象 feature のトグルとモックを有効にし、相対パスと hash ルーティングを使って静的ファイルとして直接開ける形へ出力する。

| 項目 | 本番ビルド (`vite build`) | プロトタイプビルド (`vite build --mode prototype`) | 開発 (`vite`) |
| --- | --- | --- | --- |
| Feature Toggle | OFF (未設定) | 対象 feature のみ ON (マニフェストから環境変数で渡す) | ON (`.env.development`) |
| msw | OFF | ON (`.env.prototype`) | ON |
| ルーター履歴 | browser | hash (`.env.prototype`) | browser |
| `base` | `/` | `./` | `/` |
| dpk ブリッジ | 含めない | `iframe` 内でのみ読み込む | 含めない |

本番ビルドでは対象 feature のトグルを OFF に保ち、msw・仮データ・dpk ブリッジ・対象 feature のコードが本番バンドルに含まれない不変条件を必ず設け、ビルド後の検査で担保する。

## 構成とテンプレートファイル

Vite + TanStack Start SPA で動作検証したコードテンプレートを `feature-review/` に置いている。対象リポジトリへ導入するときは、同じ役割を持つファイルを対象スタックに合わせて配置する。

- `feature-review/schema.ts`: 1 feature 分のトグル名・画面一覧・ユーザーストーリー・モデルレビューのページを定義するマニフェスト型 (`FeatureManifest`, `ScreenSpec`)。
- `feature-review/manifest.ts`: 対象 feature の変更画面・スタブ画面・操作シナリオを記述するマニフェストの例。
- `feature-review/render-page.ts`: マニフェストから、プロトタイプとモデルレビューを別ページに持つ 1 つの dpk ページの HTML (`dist-prototype/index.html`) を生成するスクリプト。
- `feature-review/model-review.html`: モデル図・状態遷移図・本人への問いかけ・Quint ソース (モデル) と DB テーブルの ER 図 (ERD) のページを書いた HTML 断片。`data-source` を持つ空の `script` には生成時に Quint ソースが入る。
- `feature-review/task-comments.qnt`: モデルレビューの断片が表示する Quint モデルの例。
- `feature-review/dpk-bridge.ts`: プロトタイプビルドだけで読み込み、アプリ側のコンポーネントへ dpk 属性を混ぜずにリンク遷移 (`data-dpk-navigate`)・アドレスバー追従 (`data-url`)・画面アクション (`dpk-action`) を中継するブリッジ。
- `feature-review/mock-start.ts`: `msw/experimental` の `defineNetwork` と `@mswjs/interceptors/fetch` の `FetchInterceptor` を使い、Service Worker なしで `fetch` をモックする起動処理。
- `feature-review/build-prototype.ts`: マニフェストの `feature` を環境変数で渡して `vite build --mode prototype` を実行し、ビルド済みアプリ (`dist-prototype/app/`) と dpk ページ (`dist-prototype/index.html`) を出力するビルドスクリプト。

### Feature Toggle とスロット差し込みの例

ビルド時に値がインライン展開される環境変数でトグルを定義すると、本番ビルドで未使用の仮実装 container ごとバンドラが除去できる。

```ts
// src/features/flags.ts
export const isTaskCommentsOn = import.meta.env.VITE_FEATURE_TASK_COMMENTS === 'on'
```

```tsx
// 既存画面の container (例: タスク一覧)
<TaskListView
  tasks={tasks}
  members={members}
  renderRowMeta={isTaskCommentsOn ? (task) => <CommentCountBadgeContainer taskId={task.id} /> : undefined}
/>
```

### 仮実装 container の境界

ハードコードする対象は未実装 API のデータだけに限定する。ログインユーザーなど既存 API で取得できるデータは、正規の loader と msw を経由して渡す。

```tsx
// src/features/task-comments/containers.stub.tsx
export const TaskCommentsContainer = ({ taskId, currentUser }: { taskId: string; currentUser: Member }) => {
  const [comments, setComments] = useState(stubComments[taskId] ?? [])
  return (
    <CommentThread
      comments={comments}
      currentUser={currentUser}
      onSubmit={(body) =>
        setComments((current) => [
          ...current,
          { id: `local-${current.length + 1}`, author: currentUser, body, postedAt: 'Just now' },
        ])
      }
    />
  )
}
```

### クライアントエントリでの本番分離

msw と dpk ブリッジは環境変数の条件付き動的 import でハイドレーション前に読み込む。条件が本番ビルドで `false` へ畳み込まれるため、本番バンドルにモックやブリッジが混入しない。

```tsx
const boot = async () => {
  if (import.meta.env.VITE_MOCK_API === 'on') {
    const { startMocking } = await import('./mocks/start.ts')
    await startMocking()
  }
  if (import.meta.env.MODE === 'prototype') {
    const { connectToPrototype } = await import('./prototype/dpk-bridge.ts')
    connectToPrototype()
  }
  startTransition(() => {
    hydrateRoot(document, <StrictMode><StartClient /></StrictMode>)
  })
}
```

## dpk プロトタイプページの画面設計

- **変更画面とストーリー順:** プロトタイプページには対象 feature が変更する画面だけをユーザーストーリー順に並べる。
- **変更なし画面のスタブ宣言:** UI からリンクされている変更なしの画面はマニフェストで `stub: true` として宣言し、`iframe` を生成しない。dpk が空フレームのプレースホルダーを表示してリンク先を受け止める。
- **`route` と `path` の分離:** 画面定義ではルーターのパスパターン (`route`) とプレビューが開く実パス (`path`) を分けて持つ。`feature-review/dpk-bridge.ts` は `route` を使ってアプリ内のリンクを dpk の画面遷移へ結びつけ、`feature-review/render-page.ts` は `path` を `iframe` の `src` (`app/index.html#<path>`) に埋め込む。
- dpk のページ仕様と本人に渡す手順は `ah skills read tools/dev-process-kit` を参照する。

## フレームワーク連携の注意点

- **SPA シェルのハイドレーション不整合:** サーバー側で SPA シェルをブラウザ履歴のまま事前描画する構成では、クライアント側が hash 履歴でハイドレーションした際に既存の `href` やアクティブ状態が更新されずリンク遷移が崩れる。ルートコンポーネントをクライアント専用描画 (`ClientOnly`) にするなど、シェルに履歴依存のマークアップを残さない設計を検討する。
- **ビルド中のモード引き継ぎ:** プリレンダリング時にビルド設定ファイルが `--mode` なしで再評価されるフレームワークでは、環境変数にビルドモードを保持して出力先や `base` の設定を一貫させる。
- **相対 `base` のアセットパス:** `base: './'` を指定してもフレームワークが `"/./assets/` のようなルート起点の URL を HTML へ出力する場合がある。`feature-review/build-prototype.ts` のようにビルド後の HTML を確認して相対パスへ補正する。
- **`pushState` を使う hash ルーター:** `hashchange` イベントが発火しないルーターでは、`feature-review/dpk-bridge.ts` のように `MutationObserver` で DOM 更新に追従して `data-dpk-navigate` と `data-url` を同期する。

## 本人と決める設計論点

対象リポジトリへ導入する際は、次の論点について推奨案を添えて本人と合意する。

- **パラメータ付き画面の扱い:** `/tasks/$taskId` のような画面は `iframe` ごとに固定の `src` を持つ。クリックした URL に追従させるのではなく、「議論のあるタスク」「コメントなしのタスク」のようにレビュー価値のある状態ごとに 1 画面として宣言する方針を推奨案として検討する。
- **ステップ間の状態持ち越し:** 同じ画面を複数ステップで参照すると同一の `iframe` が共有され、前のステップで行った投稿などの操作状態が残る。一連の操作として状態を持ち越すか、ステップごとに画面を分ける・再読み込みしてリセットするか決める。
- **ルートと画面マッピングの定義元:** マニフェストへルートパターンを手書きすると、ルート名変更時にリンク遷移が静かに壊れる。ルーターが自動生成するルート定義 (例: TanStack Router の `routeTree.gen.ts`) から導出して、ルート変更をビルドエラーで検知できる構成を検討する。
- **feature 固有 CSS の配置:** グローバルな CSS ファイルへスタイルを足すと、トグルが OFF の本番ビルドにもスタイルが残る。CSS Modules などコンポーネントとコロケーションする構成にして、トグル OFF 時にコードと一緒に除去するか決める。
- **1 ビルドあたりの feature トグル数:** 既定では 1 マニフェストにつき 1 つのトグルだけを ON にして他の未リリース機能を閉じる。同時進行中の複数 feature が同じ画面に触れる場合に、複数トグルを同時に ON にできる結合プロトタイプを用意するか決める。
- **対象スタックへの適用方針:** `feature-review/` の実装は Vite + TanStack Start SPA での実例である。対象リポジトリのフレームワーク・バンドラ・ルーティングに合わせて、ビルドモード分離・モックの差し込み口・静的書き出し方式を設計する。
