# Coding Agent 設定の配布

Claude Code、Codex、Pi、Command Code、Antigravity CLI の設定は、chezmoi によるファイル配布と `internal-cli` によるマージ・生成配布を組み合わせて管理する。
ローカル固有の設定は `.local.json` と `settings.local.json` に置き、Git 管理しない。

## Claude Code、Codex、Command Code

| ソース | 配布先 | 配布方法 |
| --- | --- | --- |
| `chezmoi/dot_claude/` | `~/.claude/` | chezmoi |
| `chezmoi/dot_codex/` | `~/.codex/` | chezmoi |
| `agents-harness/.agents/` | `~/.agents/` | chezmoi (`chezmoi/symlink_dot_agents.tmpl` による symlink)。Claude Code on the web は [docs/claude-code-generic-env.md](claude-code-generic-env.md) に従う |
| `config/agent/claude-settings.json` | `~/.claude/settings.json` | `internal-cli merge-config` |
| `config/agent/codex-config.toml` | `~/.codex/config.toml` | `internal-cli merge-config` |
| `config/agent/commandcode-config.json` | `~/.commandcode/config.json` | `internal-cli merge-config` |

各 Agent のグローバルメモリ (`~/.claude/CLAUDE.md`、`~/.codex/AGENTS.md`、`~/.commandcode/AGENTS.md`、`~/.gemini/AGENTS.md`、`~/.config/opencode/AGENTS.md`) は `~/.agents/AGENTS.md` への symlink として配布し、Pi (`~/.pi/agent/AGENTS.md`) は `AGENTS.md.tmpl` で共通メモリと Pi 固有指示を結合する。
ネイティブの skills 自動発見 (`~/.agents/skills` や各 Agent の `symlink_skills`) は使わず、全スキルは `agents-harness/skills/{group}/{name}/SKILL.md` で一元管理して `ah` CLI (`~/.local/bin/ah`) から読み込む。
`~/.claude/settings.local.json` は Claude Code が直接読むローカル上書きであり、`merge-config` の入力ではない。

### グローバルの skills、transports、slash commands (`ah` CLI)

- スキル正本は `agents-harness/skills/{group}/{name}/SKILL.md` に置く。各 Agent は `AGENTS.md` の案内に従い、初動で `ah load-context`（`model-invocable: true` のスキル一覧・Playbook の件数・現在の transport・利用可能なモデルロール一覧）を実行し、必要時に `ah skills search <query>` / `ah skills read <name|group/name>` で動的ロードする。
- frontmatter に `command: true`（または任意のコマンド名）を指定したスキルは、`ah commands deliver` により Claude Code (`~/.claude/commands/`)・Pi (`~/.pi/agent/prompts/`)・Codex (`~/.codex/prompts/`)・Command Code (`~/.commandcode/commands/`)・Antigravity (`~/.gemini/config/skills/<cmd>/SKILL.md`) 向けの slash command を機械的に生成する (`dotfiles-apply` でも実行)。
- スキルの `model-invocable` は `agents-harness/.agents/config/skill-overrides.json`（→ `~/.agents/config/skill-overrides.json`）で上書きできる。`SKILL.md` を変えずに `ah load-context` の一覧を制御する。
- 複数 Agent 協調時の transport 手順は `agents-harness/.agents/references/transports/`（→ `~/.agents/references/transports/`）に置き、`ah transport` でこの環境の transport 手順だけを参照する。runtime ごとの CLI 起動・effort 変換・resume 知識は `transports/references/agent-cli-adaption.md` に置き、各 transport から参照する。
- モデル候補の正本は Git 管理の `agents-harness/.agents/config/models.json`（→ `~/.agents/config/models.json`）に置き、環境ごとの `transport` と利用可能 `providers` は Git 管理外の `~/.agents/config/providers.local.json`（または環境変数 `AH_TRANSPORT` / `AH_PROVIDERS`）で指定する。`ah models` はこれらに従って実行可能な候補だけを返す。
- Playbook は `agents-harness/.agents/playbooks/<group>/<name>.yaml` に置き、ディレクトリ階層が id (`<group>/<name>`) になる。`ah playbooks list` / `use <name|id>` / `graph` / `validate` で操作する。
- 旧ハーネスは `agents-harness/skills/legacy/legacy-harness/` にまとめており、`/legacy-harness` から呼べる。構成と検証コマンドは `agents-harness/README.md` を参照する。

### Claude Code on the web での利用

Claude Code on the web では、`chezmoi apply ~/.agents ~/.claude/CLAUDE.md ~/.local/bin/ah ~/.claude/hooks/mise-shims.sh` と `~/.agents/config/providers.local.json`（`transport: "claude-code"`, `providers: ["claude-code"]`）および `ah commands deliver` で配布する。`ah models` と `ah transport` が環境設定に応じて自動的に Claude Code 単体向けに絞られるため、コピー配布やファイル除外は不要である。

セットアップスクリプトと更新手順の正本は [docs/claude-code-generic-env.md](claude-code-generic-env.md) を参照する。

### 外部 skill

外部リポジトリの skill は `agents-harness/skills/external/<group>/<skill>/` に置き、`ah skills` で追加・更新する。
取得元・commit・フォルダの tree SHA は `agents-harness/skills/external/skills-lock.json` に記録し、Git 管理する。
`<group>` は製品名 (`cloudflare`、`orca`) か、製品にまとまらないものは owner 名 (`d-kimuson`) にする。
group 名は `external/` の外のグループと重ねない。

```bash
ah skills add <owner>/<repo> --skill <skill> [--group <group>] [--ref <branch|tag>]  # group の既定は owner
ah skills outdated                                             # 取得元との差分を表示する
ah skills update [<group>/<skill>|<group>]...                  # 取得元の最新に置き換える
ah skills remove <group>/<skill>|<group>
```

`update` は手元で改変した skill を上書きせず、`--force` を付けたときだけ置き換える。
更新後は Git diff を確認してからコミットする。

外部 CLI の自動生成物やマシン固有ファイルなど、Git 管理外にする対象は `agents-harness/.gitignore` で除外している。

### 設定のマージ

`merge-config` は管理対象の値を優先し、target にしかないキーは保持する。
更新時は `node internal/src/cli.ts merge-config --dry-run` を先に実行する。

source から消したキーは、target にしかないキーとして残り続ける。
配布先からも消すキーは、`internal/src/cli.ts` の `CONFIG_ENTRIES` の `removedKeys` にパス (`["env", "FOO"]`) で宣言する。
`merge-config` は毎回、宣言されたキーを target から取り除いてからマージする。配布の記録に頼らないので、新しいバージョンを一度も実行していないマシンでも同じ結果になる。
取り除くキーは `--dry-run` に `-` で出る。source にも定義されたキーを宣言するとエラーになる。全マシンに反映したら、宣言を消してよい。
消す理由は宣言の隣のコメントに書く。

Claude Code の `sandbox.excludedCommands` は配列が設定ファイルをまたいで結合される。エントリは、ワイルドカードがないと引数なしの完全一致になるため、`orca *` のように `*` を付ける。
`chezmoi`・`home-manager`・このリポジトリの `node internal/src/cli.ts` (`.claude/settings.json`) は `$HOME` や `~/.claude/settings.json` に書き込むため、サンドボックスの外で動かす。auto モードの分類器による確認は残る。

Claude Code の `hooks` だけは、イベントごとの配列も外部ツール (Orca など) が登録した hook を残してマージする。
前回配布した hooks を `~/.local/state/dotfiles/claude-settings-hooks.json` に記録し、今回と前回の config にない command の hook を外部のものとみなす (`internal/src/merge-config/hooks.ts`)。
記録がない初回は config にあるイベントを置き換え、消える hook を警告に出す。外部ツールのものなら、そのツールで登録し直す。

node など mise で入れるツールで動く hook は `~/.claude/hooks/mise-shims.sh` 経由で呼ぶ (理由はスクリプトのコメント)。

### ローカルプラグイン (mods)

`chezmoi/dot_claude/local-plugins/` (→ `~/.claude/local-plugins/`) の各サブディレクトリを、Claude Code が全セッションでプラグインとして読み込む。
読み込みは `config/agent/claude-settings.json` の `env` で有効にする。`CLAUDE_CODE_PLUGIN_DIRS` がこのディレクトリを指し、`CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1` が [mods](https://code.claude.com/docs/en/plugins/mods/overview) の hooks module (`hooks/register.ts`) を読み込ませる。
mods は early access で、この環境変数がないと hooks module は読み込まれない。

`self-compact` は、Claude が自分のコンテキストを compact して作業を続けるための `compact` ツールを追加する。
`$.session.compact()` はターンの実行中に呼べないため、ツール呼び出しでは予約だけを記録し、`turn.complete` で compact したあとに `resume` のプロンプトで次のターンを始める。
compact の対象はセッション本体のコンテキストなので、サブエージェントからの呼び出しは断り、サブエージェントのターン完了では発火しない。
`mcp__<plugin>__<name>` 形式のツールは既定で ToolSearch の裏に回るため、`tool.describe` でプロンプトのツール一覧に固定する。

source state の `dot_claude-plugin` は配布先で `.claude-plugin` になる。型定義 (`.claude-plugin/types/`) と `tsconfig.json` は Claude Code がプラグインの読み込み時に配布先へ生成するため、型検査とテストは配布先で実行する。

```bash
pnpm --dir internal exec tsc -p ~/.claude/local-plugins/self-compact --noEmit
cd ~/.claude/local-plugins/self-compact && claude plugin test
```

## language-guard (応答テキストの日本語固定)

モデルのユーザー向けテキストが英語・中国語へドリフトするのを、Claude Code と pi の両方で防ぐ。
thinking は対象外で、応答のテキスト部分だけを判定する。
判定ロジックは `chezmoi/dot_claude/hooks/language-guard/detect.mts` (→ `~/.claude/hooks/language-guard/detect.mts`) に集約し、
pi 側の `detect.mts` はそこへの symlink (`symlink_detect.mts`) である。

| タイミング | Claude Code (`hook.mts`) | pi (`extensions/language-guard/index.ts`) | 動作 |
| --- | --- | --- | --- |
| ユーザー入力時 | `UserPromptSubmit` | `before_agent_start` | 日本語で応答するリマインダーを添える (予防) |
| ツール呼び出しに添えた途中経過 | `PostToolUse` | `turn_end` (toolCall あり) | ドリフトしていたら注意を差し込む。作業は止めない |
| 最終応答 | `Stop` | `turn_end` (toolCall なし) | ドリフトしていたら 1 回だけ日本語で書き直させる |

- 判定前にコードブロック・インラインコード・URL・パス・識別子・表・引用を除去する。
  中国語は仮名を含まない漢字文 (日本語で使わない簡体字を含むか、漢字が長く続く) が 1 文でもあれば違反、
  英語は 8 語以上の英語行が散文の一定比率を占めたら違反とする (コミットメッセージ列挙などを想定し、箇条書きの英語行は軽く数える)。
- 直前のユーザー入力が出力言語として英語・中国語を指定したターン (「英語で」「英訳」「in English」など) は検査しない。
  「英語で書かれた〜」のように入力側を指す言い回しや、「日本語に訳して」のように日本語を求める入力は対象外。
- pi は対話モード (`tui` / `rpc`) でのみ動き、subagent などの headless 実行には触らない。

Claude Code の hook は `config/agent/claude-settings.json` の `hooks` に登録する。
変更時は次を実行する。

```bash
cd internal && npx vitest run src/language-guard && npx tsc -p . --noEmit
```

## キーバインド

キーバインドは `config/agent/keybindings.json` を正本とし、`internal-cli keybindings deliver` で各エージェントへ配布する。
target ごとの対応表と更新方法は [キーバインドの配布](keybindings.md) を参照する。

## Command Code

Command Code は `~/.agents/skills` を直接発見するため、`~/.commandcode/skills` は作らない。
MCP は `mcp deliver` の `command-code` target が `~/.commandcode/mcp.json` をテンプレートから全置換する ([MCP 設定の配布](mcp.md))。
`config/agent/commandcode-config.json` の管理キーを `merge-config` が適用し、`installed` や `firstMessageSent` などの実行時キーは残す。
モデルを変えるときは `config/agent/commandcode-config.json` を更新して `merge-config` を実行する。
`telemetry: false` で `ingestion.claicode.com` への利用テレメトリ (ユーザー ID とコマンド行動) を止める。
`DO_NOT_TRACK=1` でも同じく止まるが、他のツールにも影響するためこのキーで個別に切る。
自己更新は `shell/envrc.sh` で止めている ([ツール管理](tool-management.md))。

`~/.commandcode/` に import された skills、commands、AGENTS.md の複製は `chezmoi/run_once_before_migrate-commandcode.sh` で削除する。

## Antigravity CLI

`chezmoi/dot_gemini/` (→ `~/.gemini/`) が `AGENTS.md` symlink、skills manifest（空）、statusline スクリプトを持つ。
MCP は `mcp deliver` の `antigravity` target が `~/.gemini/config/mcp_config.json` を全置換し、キーバインドは `keybindings deliver` が `~/.gemini/antigravity-cli/keybindings.json` へ配る。
`config/agent/antigravity-settings.json` の管理キーは `merge-config` が `~/.gemini/antigravity-cli/settings.json` へマージする。agy の `settings.json` には独立した effort キーがないため、デフォルトの effort は `model` に effort 付きラベルを指定して設定する。statusline スクリプト本体は `chezmoi/dot_gemini/antigravity-cli/executable_statusline.sh` (→ `~/.gemini/antigravity-cli/statusline.sh`) に置く。

## Pi

Pi の共有設定とモデルプロファイルは `config/agent/pi-agent/` に置く。
`internal-cli pi-agent deliver` は共有設定、モデルプロファイル、Git 管理外の `.local.json` をマージして `~/.pi/agent/` へ配布する。

| ソース | 配布先 |
| --- | --- |
| `config/agent/pi-agent/settings.json` | `~/.pi/agent/settings.json` |
| `config/agent/pi-agent/models.json` | `~/.pi/agent/models.json` |
| `chezmoi/private_dot_pi/private_agent/` | `~/.pi/agent/` の AGENTS、拡張、skills など (keybindings を除く) |

`internal-cli pi-agent deliver` は旧 `~/.pi/agent/agents/frontend_worker.md` を削除する。

`~/.pi/agent/AGENTS.md` は `AGENTS.md.tmpl` から生成し、Pi 固有の指示 (pueue、タイムアウト) だけを持つ。

キーバインドは `config/agent/keybindings.json` から `keybindings deliver` が生成する ([キーバインドの配布](keybindings.md))。

Git 管理外の `providers.local.json` は利用可能な provider を指定する。
`settings.local.json`、`models.local.json`、`agents/*.local.json` はマシン固有の上書きである。

Pi の共有設定、モデルプロファイル、または local provider を変更したら、次を実行する。

```bash
node internal/src/cli.ts pi-agent deliver --dry-run
node internal/src/cli.ts pi-agent deliver
npx vitest run internal/src/pi-agent/deliver.test.ts
```

Nexus (`nexus pi on`) は `~/.pi/agent/settings.json` の `defaultProvider` / `defaultModel` を `fireworks` / `auto` に上書きし、`enabledModels` に `fireworks/**` を足す。
`nexus pi on` を実行した後は `node internal/src/cli.ts pi-agent deliver` を再実行して、`model-profiles.json` の既定モデルと scoped を戻す。
`nexus pi on` が書く `fireworks` provider のモデルは `~/.pi/agent/models.json` に残る。

### MCP

Pi の MCP は組み込みの `builtin:mcp` を使う。`pi-mcp-adapter` は入れない。

- adapter は `/mcp` を登録して組み込みを置き換え、インストール時に `~/.pi/agent/settings.json` へ `-builtin:mcp` を書き込む。
  このファイルは `pi-agent deliver` の生成物なので、配布のたびにその書き込みが巻き戻り、起動のたびに組み込みの `mcp` が読み込まれなかった旨の警告が出る。
- サーバー定義は `~/.pi/agent/mcp.json` (`mcp deliver` の配布先) をそのまま読める。
- OAuth を使うサーバーは `/mcp` または `pi mcp login <server>` でサインインする。トークンは `~/.pi/agent/mcp-auth.json` に保存される。

### model-profiles.json の制約

- プロファイル名とエージェントの対応は `internal/src/pi-agent/deliver.ts` の `AGENT_MODEL_PROFILES` が唯一の定義場所。
  `model-profiles.json` 単体では「どのプロファイルを誰が使うか」は決まらない。
- `provider/model:thinking` の thinking 部分は **pi-subagents の既知レベル (`off` / `minimal` / `low` / `medium` / `high` / `xhigh` / `max`) のみ**使うこと。
  provider 独自のレベル名 (例: `hard`) を指定すると、pi-subagents の `applyThinkingSuffix` が
  固定リストで既存サフィックスを判定するため、二重付与 (`provider/model:hard:hard`) が起きてゲートウェイに拒否される。
  2026-08 時点で上流修正は未対応のため、レベルを増やす場合は上流 (nicobailon/pi-subagents) の修正を先行させること。

### self-compact (pi の自己 compact)

pi extension `chezmoi/private_dot_pi/private_agent/extensions/self-compact.ts`
(→ `~/.pi/agent/extensions/self-compact.ts`) は、Claude Code の self-compact プラグインと同じ名前・同じ引数の `mcp__self-compact__compact` ツールを追加する。
`ctx.compact()` は実行中のエージェントを中断するため、ツールは予約を記録し、`terminate: true` を返してターンを終える (同じバッチのツールがすべて終了を求めたときだけ効く)。システムプロンプトのツール一覧に載せるため `promptSnippet` を付ける。`agent_settled` で compact し、`pi.sendUserMessage()` で `resume` を送って次の実行を始める。
compact に失敗したときは、理由を `resume` の前に付けて送る。
print・json モードでは実行が終わるとプロセスも終わり、`resume` を続けられないため、ツールは予約を断る。
変更時は `npx vitest run internal/src/pi-agent/self-compact.test.ts` を実行する。

### loop-guard (反復ループの中断)

pi extension `chezmoi/private_dot_pi/private_agent/extensions/loop-guard.ts`
(→ `~/.pi/agent/extensions/loop-guard.ts`) は、ストリーミング中の text / thinking の末尾が周期的な反復 (例: `< < < ...`、同じ文の数百回の繰り返し) になったら `ctx.abort()` で応答を止める。
DeepSeek を Fireworks の Ultra-fast で使うと、長い文脈で thinking や text が反復に退化し、`maxTokens` まで出力してしまうことがある。
検出は末尾 4000 字だけを見て、周期 1〜400 字・12 回以上・800 字以上の反復を対象にする。
変更時は `npx vitest run internal/src/pi-agent/loop-guard.test.ts` を実行する。

### lazydsh (Nexus の Fireworks モデルを 1214 / 1214-ultrafast で使う)

DeepSeek Harness の TUI `lazydsh` は mise の `npm:lazydsh` で入れる (`allow_low_downloads = true` が必要)。
`~/.local/bin/lazydsh` のラッパーが `nexus key export` のキーを `FIREWORKS_API_KEY` に渡し、`~/.config/lazydsh/nexus-patch.yml` と `~/.config/lazydsh/prompts-patch.yml` を `--patch` で読み込む。
この patch は `nexus deepseek on` が書く `~/.dsh/nexus/profiles/nexus/cordis.patch.yml` から作った Fireworks provider 設定で、`apiKeyEnv` を外し、1214 / 1214-ultrafast の行に `reasoningEfforts` (`off`/`low`/`medium`/`high`) を追加している (Nexus の DSH ランタイムは official dsh 専用のため、lazydsh はこの patch で Nexus のモデルカタログだけを再利用する)。
`prompts-patch.yml` は `prompts-plugin.mjs` を読み込み、Pi のプロンプトテンプレート (`~/.pi/agent/prompts/*.md`、`<cwd>/.pi/prompts/*.md`、`<cwd>/.agents/prompts/*.md`) を lazydsh のスラッシュコマンドとして登録する。`$ARGUMENTS` / `$1` などの引数展開は Pi と同じ。
既定の選択は `~/.dsh/lazydsh-model.json` に保存される。Nexus のカタログ更新に追従する必要がある場合は patch を作り直す。

lazydsh 本体の TUI ステータス行は `scripts/patch-lazydsh-statusline.mjs` でパッチし、context バー (`🧠`)・速度 (`⚡`)・累計 token (`↑`/`↓`/`R`)・cache hit (`CH`) を provider/model/dir の行の上に表示する。lazydsh を更新したら再実行する。

## 設定変更の反映

Coding Agent の設定を変更した場合は、対応する配布経路を必ず実行する。
chezmoi のファイルを変更しただけでは `config/` 配下のマージ・生成設定は更新されない。
逆に `config/` だけを変更しても chezmoi 管理ファイルは更新されない。
キーバインドは [キーバインドの配布](keybindings.md) の手順で `keybindings deliver` を実行する。
