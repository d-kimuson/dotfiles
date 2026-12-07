import type { CommandSpec } from './registry.ts'
import { createCollectionCommand } from './commands/collection.ts'
import { createPromptCommand } from './commands/prompt.ts'
import { createVerifyCommand } from './commands/verify.ts'

/** legacy-harness サブコマンド定義。ここに足すだけで `--help` に反映される。 */
export function createRootCommand(): CommandSpec {
  return {
    name: 'ah legacy-harness',
    summary: '旧ハーネスの Playbook / Principle / Prompt 管理 CLI',
    description:
      '旧ハーネスの playbooks / principles を一覧・検索し、本文をプロンプトとして出力する。' +
      'コマンドは宣言的に登録され、help は自動生成される。',
    options: [
      {
        flags: '--root <dir>',
        description: 'harness root を明示する（既定: ~/.agents。開発中は --root . で cwd を利用）',
      },
    ],
    subcommands: [
      createCollectionCommand('playbook'),
      createCollectionCommand('principle'),
      createPromptCommand(),
      createVerifyCommand(),
    ],
    examples: [
      'ah legacy-harness playbooks list --page 1 --per-page 10',
      'ah legacy-harness playbooks search bug --page 1',
      'ah legacy-harness principles search 検証',
      'ah legacy-harness prompt initialize-project',
      'ah legacy-harness verify',
    ],
  }
}
