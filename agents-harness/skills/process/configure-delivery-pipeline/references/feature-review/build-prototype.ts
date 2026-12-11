/**
 * prototype/manifest.ts に書いた feature の機能レビューページを作る。
 * その feature のトグルを有効にして API をモックしたアプリと、アプリの画面を iframe で並べるプロトタイプのページ、
 * Quint モデルのレビューページを 1 つの dpk ページにまとめる。
 *
 *   dist-prototype/index.html   dpk ページ (プロトタイプ + モデルレビュー)
 *   dist-prototype/app/         ページの iframe が読み込むアプリ
 */
import { spawnSync } from 'node:child_process'
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { manifest } from '../prototype/manifest.ts'
import { APP_DIR, inlineSources, renderFeaturePage } from '../prototype/render-page.ts'

const out = 'dist-prototype'
const built = join(out, 'build', 'client')

rmSync(out, { recursive: true, force: true })

const vite = spawnSync('vite', ['build', '--mode', 'prototype'], {
  stdio: 'inherit',
  env: { ...process.env, [`VITE_FEATURE_${manifest.feature}`]: 'on' },
})
if (vite.status !== 0) process.exit(vite.status ?? 1)

cpSync(built, join(out, APP_DIR), { recursive: true })
rmSync(join(out, 'build'), { recursive: true })

// Start はシェルのアセット URL を `/<base>assets/…` と書く。base が './' だと `/./assets/…` になり、
// シェルの隣ではなくサーバーのルートを指す。
const shell = join(out, APP_DIR, 'index.html')
writeFileSync(shell, readFileSync(shell, 'utf8').replaceAll('"/./assets/', '"./assets/'))

const reviewPages = inlineSources(readFileSync(manifest.reviewPages, 'utf8'), (path) => readFileSync(path, 'utf8'))
writeFileSync(join(out, 'index.html'), renderFeaturePage(manifest, reviewPages))
console.log(`feature review: ${join(out, 'index.html')}`)
