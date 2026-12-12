# macOS

## 計測

```sh
node <skill-dir>/scripts/measure-mac.ts > <record-dir>/before.json
node <skill-dir>/scripts/measure-network-mac.ts > <record-dir>/before-network.json
```

- それぞれ 30〜60 秒かかる。ネットワークの計測は回線に負荷をかけるため、大きなダウンロードや同期が動いていないときに実行する。`bytes` が null の場所は計測できていない (TCC の保護など)。`partial: true` は一部だけ読めた値である。
- Claude Code のサンドボックスの中では `sysctl`・`ps`・`nix` が拒否され、値が null になる。計測と、`$HOME` を書き換える施策はサンドボックスの外で実行する。
- 計測に無い大きい場所は `du -xhd1 ~`・`du -xhd1 ~/Library`・`docker system df` で探す。
- `isLaptop` が true の場合、バッテリー消費を増やす提案 (常駐の追加、省電力の無効化) をしない。

## 自動実行

本人が承認済みの施策である。前提を満たすものだけを、承認を取らずに上から順に実行する。

| 施策 | コマンド | 前提 |
| --- | --- | --- |
| `~/Library/Caches` | `find ~/Library/Caches -mindepth 1 -maxdepth 1 ! -name ms-playwright -exec rm -rf {} +` | 権限で消せないファイルの失敗は無視する |
| パッケージキャッシュ | `pnpm store prune`、`uv cache clean`、`npm cache clean --force` | 存在するコマンドだけ実行する |
| npx のキャッシュ | `node <skill-dir>/scripts/prune-npx.ts --apply` | 無い。実行中のプロセスが使っているディレクトリ (`npm exec` で動く MCP サーバなど) は残る |
| Nix GC | `home-manager expire-generations '-14 days'` → `nix-collect-garbage --delete-older-than 14d` | 数十分かかるためバックグラウンドで実行し、完了を待ってから計測する |
| Docker | `docker system prune -a -f` | `docker info` が応答する。ボリュームは消さない。ディスクが満杯でデーモンが応答しない場合は、他の施策の後に再試行する |
| Docker Desktop | Docker Desktop が動いていなければ `open -a Docker` で起動し、`docker --context desktop-linux info` が応答してから `docker --context desktop-linux system prune -a -f` を実行する。起動した場合は最後に `osascript -e 'quit app "Docker Desktop"'` で終了する | `docker context inspect desktop-linux` が成功する。ボリュームは消さない。普段のコンテキストが colima でも、Docker Desktop の仮想ディスクは別に残るため実行する |
| pnpm の旧版のストア | `pnpm store path` の親ディレクトリにある今の版以外の `v*` ごとに、そのストアを使う pnpm の major で `mise exec pnpm@<major> -- pnpm store prune` を実行する。major は `~/repos` と `~/sms` 直下の `package.json` の `packageManager` から集め、`mise exec pnpm@<major> -- pnpm store path` で対応を確かめる。どの major にも対応しないストアは `rm -rf` で消す | 今の版のストアの `pnpm store prune` より後に実行する |
| Playwright の古い版 | `node <skill-dir>/scripts/prune-playwright.ts` で対象を確かめ、`--apply` を付けて消す | `~/Library/Caches` の施策より後に実行する |
| Xcode の DerivedData | `rm -rf ~/Library/Developer/Xcode/DerivedData` | `xcodebuild` が動いていない (`pgrep -x xcodebuild` が空)。Xcode を開いたままでも Xcode が作り直す |
| Gradle のキャッシュ | `rm -rf ~/.gradle/caches` | `~/.gradle/caches` がある。Gradle のデーモンが動いていない (`pgrep -f GradleDaemon` が空) |

施策ごとに、実行前後の対象の大きさ (`du -sk`、ディスクの空き) から解放量を記録する。Docker は prune の直後に `Docker.raw` が縮まないため、`docker system prune` が出力する `Total reclaimed space` を解放量にする。

## 提案の候補

計測で該当したものだけを提案に載せる。

| 施策 | 調べ方 | 実行 | リスク |
| --- | --- | --- | --- |
| git worktree の削除 | `node <skill-dir>/scripts/find-stale-worktrees.ts [<root>...]` (既定は `~` から 4 階層)。候補ごとに `sessionLogs` と `handoffs` を読み、何をしていたか・最後の会話・削除してよい理由をまとめる。作業が続いていそうな候補は外す。`sessionLogs` が空なら、main の repo のログ (`~/.claude/projects/<repo のパス>/`) を worktree のパスで grep する。worktree へ移ったセッションのログは main の repo 側に残るためである | `orcaWorktree` がある候補は `orca worktree rm --worktree <orcaWorktree> --json` で Orca のカードごと消す。無い候補は `git worktree remove <path>` → `git worktree prune`。どちらもブランチは残す | 作業中の worktree を消す。`ignoredFilesToKeep` のファイルも消える |
| worktree の `node_modules` | `du -sk <worktree>/node_modules` | `rm -rf` | 次回 `pnpm install` が要る |
| Docker のボリューム | `docker system df -v` | `docker volume rm <name>` | DB などのデータが消える |
| ローカル LLM のモデル | `ollama list`、`du -sh ~/.cache/huggingface/hub/*` | `ollama rm <model>`、`rm -rf <model-dir>` | 再ダウンロードが要る |
| 使っていないアプリ | `/Applications` の大きいアプリと `mdls -name kMDItemLastUsedDate` | アプリと `~/Library/{Caches,Logs}` の関連ファイルを消す。`~/Library/Application Support` は「守ること」に従って残し、大きさを本人に示す。`root` が所有するアプリ (App Store のアプリ) は `! sudo rm -rf <app>` を本人に示す | 無い |
| `~/Downloads` の大きいファイル | `find ~/Downloads -size +500M` | 本人が選んだものを消す | 本人以外に要否が分からない |
| Xcode のシミュレータ | `du -sh ~/Library/Developer/CoreSimulator`、`xcrun simctl list devices unavailable` | `xcrun simctl delete unavailable` | 無い |
| 残存プロセス | 計測の `processCounts`、`ps -Ao pid,tty,etime,command` | `gradle --stop`、TTY の無い古い claude プロセスの `kill` | 稼働中のセッションを止める |
| 再起動 | スワップが物理メモリの 10% を超える | 本人が再起動する | 作業が中断する |
| Spotlight の索引 | `mdutil -as` | `! sudo mdutil -a -i off`。戻すときは `-i on` | Spotlight と Raycast の File Search が使えなくなる |
| ログイン項目と常駐 | 計測の `startup` と `launchctl list` を、維持 (OS・入力・セキュリティ・常用アプリ)・要確認 (使うときだけ起動すれば足りるもの)・停止推奨 (使っていないアプリのアップデータや常駐) に分ける | 停止推奨はファイルを消さず `launchctl bootout gui/$(id -u)/<label>` と `launchctl disable` で止める。ログイン項目は「システム設定 > 一般 > ログイン項目」で外す | 機能が動かなくなる。`launchctl enable gui/$(id -u)/<label>` と `launchctl bootstrap gui/$(id -u) <plist>` で戻す |
| ブラウザのメモリ | 計測の `chromiumApps` (タブ・拡張・GPU のプロセス別の RSS) | 拡張の整理 (重い広告ブロッカーの重複など)、メモリセーバーの有効化。拡張のファイルには触れず、設定画面の手順を示す | 無い |
| ブラウザの GPU とコードのキャッシュ | 計測の `chromiumCaches` | ブラウザを終了してから対象のディレクトリを消す | 初回の描画が遅くなる。`CacheStorage` を消すと PWA のオフラインデータも消える。Cookie・ログイン・拡張のデータは対象外 |
| DNS | `before-network.json` の `idle.dnsCached` の中央値が 50ms を超える。`primaryResolver.interface` が `utun*` (VPN) の場合は提案しない | 本人がルーターか「システム設定 > ネットワーク」で DNS を変える | 社内名が引けなくなる |
| Wi-Fi・回線 | `wifi` の信号 (-67 dBm より弱い)、`routerDuringLoad` と `idle.router` の中央値の差、`responsivenessRpm` が 200 未満。`defaultRouteInterface` が `utun*` (VPN) の場合、外部への遅延は VPN の経路を含むため回線の判断に使わない | ルーターに近い場所、5GHz の空いたチャネル、有線接続、ルーター〜ONU の LAN ケーブルの規格を本人が確かめる。負荷時にルーターへの遅延も上がるなら Wi-Fi 側、外部だけ上がるなら回線側の詰まりである | 無い |
| 裏トラフィック | `idleTrafficTop` に待機中も大きく通信するプロセスがある | 同期や P2P の設定を本人が見直す | 同期が遅れる |
| ディスクの健全性 | `machine.smartStatus` が `Verified` でない | 本人がすぐバックアップを取り、修理を検討する | 無い |
| Nix の自動 GC | home-manager の設定に `nix.gc.automatic` が無い | dotfiles の home-manager 設定に足す | 無い |

## 設定を変えるとき

`defaults write`・`launchctl disable`・`pmset` などで設定を変える前に、元の値を `<record-dir>/backup/` に書き出し (`defaults export <domain> <file>`、`launchctl print-disabled gui/$(id -u)` と止めるジョブの plist のパス、`pmset -g custom`)、戻すコマンドを `<record-dir>/rollback.sh` にまとめる。

## 守ること

- FileVault・Gatekeeper・SIP・XProtect・ファイアウォール・ソフトウェアアップデートを無効にしない。
- キーチェーン、ブラウザのプロファイル (Cookie・ログイン情報・履歴)、`~/Library/Application Support` の個人データを消さない。
- エージェントは `sudo` を使えない。`sudo` が要る施策は `! sudo <command>` を本人に示す。
