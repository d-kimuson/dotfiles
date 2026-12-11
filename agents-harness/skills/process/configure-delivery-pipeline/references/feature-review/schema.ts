/** 1 feature の機能レビューページを作るために必要な情報: トグル、画面、ストーリー、モデルレビュー。 */
export type FeatureManifest = {
  /** プロトタイプビルドで有効にする機能トグル: `VITE_FEATURE_<feature>=on`。 */
  feature: string
  title: string
  /** dpk の storage key。再ビルドしても変えず、レビュー途中の下書きを残す。 */
  storageKey: string
  baseUrl: string
  /**
   * プロトタイプのページの後ろに並べる `<dpk-page>` 要素を書いた HTML 断片 (アプリのルートからのパス)。
   * 断片の中の `<script type="text/plain" data-source="<path>"></script>` には、生成時に `<path>` のファイルの中身が入る。
   */
  reviewPages: string
  apps: {
    id: string
    name: string
    actor?: string
    screens: ScreenSpec[]
  }[]
  activities: {
    id: string
    name: string
    stories: {
      id: string
      name: string
      description?: string
      steps: { id: string; name: string; description?: string; situation?: string; screen: string }[]
    }[]
  }[]
}

export type ScreenSpec = {
  id: string
  title: string
  description?: string
  /** ルーターのパスパターン。アプリ内のリンクがこのパターンに一致すると、プロトタイプはこの画面へ移動する。 */
  route: string
  /** プレビューが開くパス。 */
  path: string
  /** 機能がリンクする、変更しない画面。宣言だけして描画しない。 */
  stub?: boolean
  actions?: { id: string; label: string; fill?: Record<string, string> }[]
}
