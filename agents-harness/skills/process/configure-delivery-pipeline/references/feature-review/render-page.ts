import type { FeatureManifest, ScreenSpec } from './schema.ts'

const DPK_VERSION = '0.5.2'

/** ページの隣に置くビルド済みアプリの場所。プレビューは `<APP_DIR>/index.html#<path>` を読み込む。 */
export const APP_DIR = 'app'

const previewId = (screen: ScreenSpec) => `${screen.id}-desktop`

const escapeAttr = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

/** `<script type="application/json">` の中の JSON が要素を閉じないようにする。 */
const scriptJson = (value: unknown) => JSON.stringify(value, null, 2).replaceAll('</', '<\\/')

const baseData = (manifest: FeatureManifest) => ({
  title: manifest.title,
  baseUrl: manifest.baseUrl,
  apps: manifest.apps.map((app) => ({
    id: app.id,
    name: app.name,
    ...(app.actor && { actor: app.actor }),
    screens: app.screens.map((screen) => ({
      id: screen.id,
      title: screen.title,
      ...(screen.description && { description: screen.description }),
      previews: [{ id: previewId(screen), viewport: 'desktop', url: screen.path }],
      ...(screen.actions && {
        actions: screen.actions.map(({ id, label }) => ({ id, label })),
      }),
    })),
  })),
  activities: manifest.activities.map((activity) => ({
    id: activity.id,
    name: activity.name,
    stories: activity.stories.map((story) => ({
      id: story.id,
      name: story.name,
      ...(story.description && { description: story.description }),
      steps: story.steps.map(({ screen, ...step }) => ({ ...step, panes: [{ screen }] })),
    })),
  })),
})

const SOURCE_SLOT = /<script type="text\/plain" data-source="([^"]+)"><\/script>/g

/** レビューページの断片にある `data-source` の空の script へ、そのパスのファイルの中身を入れる。 */
export const inlineSources = (fragment: string, read: (path: string) => string): string =>
  fragment.replaceAll(SOURCE_SLOT, (_, path: string) => {
    const source = read(path)
    if (/<\/script/i.test(source)) throw new Error(`${path} contains "</script", which would close the element`)
    return `<script type="text/plain">\n${source}</script>`
  })

/**
 * 1 feature の機能レビューページ。先頭のページはプロトタイプで、変更した画面はプロトタイプビルドへの iframe、
 * 変更しない画面はプレビューなしで宣言してアプリのリンク先として残す。続くページはモデルレビューの断片から入れる。
 */
export const renderFeaturePage = (manifest: FeatureManifest, reviewPages: string): string => {
  const frames = manifest.apps
    .flatMap((app) => app.screens)
    .filter((screen) => !screen.stub)
    .map(
      (screen) =>
        `      <iframe slot="preview" data-preview-id="${previewId(screen)}" title="${escapeAttr(screen.title)}" src="${APP_DIR}/index.html#${escapeAttr(screen.path)}"></iframe>`,
    )
    .join('\n')
  return `<!doctype html>
<title>${escapeAttr(manifest.title)}</title>
<meta charset="utf-8">
<link rel="icon" href="data:,">
<script type="module" src="https://cdn.jsdelivr.net/npm/dev-process-kit@${DPK_VERSION}/dist/index.js"></script>
<style>
  html, body { height: 100%; margin: 0; }
  dpk-app { display: block; height: 100%; }
  iframe[slot="preview"] { display: block; width: 100%; border: 0; }
  dpk-code[slot="code"] { --dpk-code-max-height: none; }
</style>

<dpk-app lang="ja" storage-key="${escapeAttr(manifest.storageKey)}" page-nav="sidebar-wide">
  <script type="application/json">${scriptJson({ title: manifest.title })}</script>
  <dpk-page name="prototype" label="プロトタイプ">
    <dpk-view-prototype>
      <script type="application/json">
${scriptJson(baseData(manifest))}
      </script>
${frames}
    </dpk-view-prototype>
  </dpk-page>

${reviewPages.trim()}
</dpk-app>
`
}
