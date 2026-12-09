import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ContentKind } from '../content.ts'
import { CONTENT_SPECS } from '../content.ts'

export type FixtureEntry = {
  kind: ContentKind
  name: string
  /** undefined: name/description を自動生成, null: frontmatter なし */
  frontmatter?: Record<string, string> | null
  body?: string
  /** false にすると README.md を作らない。 */
  readme?: boolean
  /** 本文ファイルを作らない。 */
  omitFile?: boolean
}

export type FixturePrompt = {
  /** 拡張子を除いたファイル名。 */
  name: string
  content: string
}

export type HarnessFixture = {
  root: string
  cleanup: () => void
}

/** テスト用の harness ディレクトリを作る。 */
export function createHarnessFixture(
  entries: FixtureEntry[] = [],
  prompts: FixturePrompt[] = [],
): HarnessFixture {
  const root = mkdtempSync(join(tmpdir(), 'agent-core-'))
  mkdirSync(join(root, '.agents'), { recursive: true })

  for (const entry of entries) {
    const spec = CONTENT_SPECS[entry.kind]
    const dir = join(root, '.agents', 'skills', 'legacy-harness', spec.dirName, entry.name)
    mkdirSync(dir, { recursive: true })

    if (entry.omitFile !== true) {
      const frontmatter =
        entry.frontmatter === undefined
          ? { name: entry.name, description: `${entry.name} の説明` }
          : entry.frontmatter
      const header =
        frontmatter === null
          ? ''
          : `---\n${Object.entries(frontmatter)
              .map(([key, value]) => `${key}: ${value}`)
              .join('\n')}\n---\n\n`
      writeFileSync(join(dir, spec.fileName), `${header}${entry.body ?? '# Body\n'}`)
    }

    if (entry.readme !== false) {
      writeFileSync(join(dir, 'README.md'), `# ${entry.name}\n`)
    }
  }

  for (const prompt of prompts) {
    const dir = join(root, '.agents', 'skills', 'legacy-harness', 'prompts')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${prompt.name}.md`), prompt.content)
  }

  return {
    root,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}
