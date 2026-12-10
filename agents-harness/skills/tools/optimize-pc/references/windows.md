# Windows

## 計測

```powershell
pwsh -NoProfile -File <skill-dir>/scripts/measure-windows.ps1 > <record-dir>/before.json
```

- 30〜60 秒かかる。読み取りだけで設定を変えない。PowerShell 7 が無い場合は `powershell` で実行する。
- `isAdmin` が false の場合、SMART (`storage.physicalDisks` の温度・摩耗) と `fsutil` の値が null になることがある。必要なら本人に管理者の PowerShell で実行してもらう。失敗したセクションは null になり、理由が `errors` に残る。
- `network.wifi.fields` のキーは OS の表示言語のままである。
- 手順 3 のロードアベレージの代わりに、`(Get-Counter '\Processor(_Total)\% Processor Time' -SampleInterval 5).CounterSamples.CookedValue` が 30% を下回るのを待つ。
- 負荷時の遅延 (bufferbloat) とスループットはスクリプトで測らない。ping が悪い・回線が遅いと本人が訴える場合に、`curl.exe -o NUL -w "%{speed_download}" https://speed.cloudflare.com/__down?bytes=500000000` の実行中に `network.gateway` と `1.1.1.1` へ `ping -n 10` を打ち、アイドル時の `network.ping` と比べる。
- `machine.isLaptop` が true の場合、バッテリー消費を増やす提案 (常駐の追加、省電力の無効化) をしない。

## 自動実行

本人が承認済みの施策である。前提を満たすものだけを、承認を取らずに上から順に実行する。

Windows ではまだ承認済みの施策が無い。本人が「次回から自動実行する」にチェックした施策を、前提と一緒に足していく。

| 施策 | コマンド | 前提 |
| --- | --- | --- |

## 提案の候補

計測で該当したものだけを提案に載せる。区分の S はほぼ無リスク、A は詳細な調整、B は本人の手作業である。

| 区分 | 施策 | 調べ方 | 実行 | リスクと戻し方 | 再起動 |
| --- | --- | --- | --- | --- | --- |
| S | 宣伝・不要な常駐の無効化 | `startup` の各項目を 維持 / 要確認 / 停止推奨 に分ける | `Run` は `StartupApproved` で無効にし、タスクは `Disable-ScheduledTask`、サードパーティのサービスは `Set-Service -StartupType Manual`。削除しない | 常駐の機能が起動時に動かない。有効に戻せる | 次回ログオン |
| S | 一時ファイル | `storage.cleanup` | `$env:TEMP`・`C:\Windows\Temp` の 7 日以上前のファイルとごみ箱のうち、本人が確かめた範囲を消す | 戻せない | 不要 |
| S | ブラウザのキャッシュ | `browsers.<name>.caches` | ブラウザを終了してから、計測で挙げたキャッシュのフォルダだけを消す | 初回の表示とシェーダのコンパイルが遅くなる。自動で再生成される | 不要 |
| S | ブラウザのメモリ設定 | `browsers.<name>.profiles[].preferences` のファイルを読む | メモリセーバーを有効、バックグラウンド実行・プリロードを無効、使っていない組み込み AI・翻訳・使用統計を無効にする。WebGPU・ハードウェアアクセラレーション・ログインは変えない | 閉じたタブの再読み込みが増える。設定画面で戻せる | ブラウザの再起動 |
| S | USB の省電力 | `input.usbEnhancedPowerManagement` の入力デバイスが 1、`input.usbSelectiveSuspend` が有効 | 0 にする (管理者) | ノート PC ではバッテリー消費が少し増える。値を 1 に戻せる | デバイスの再接続 |
| S | TRIM | `storage.trim.value` が 1 | `fsutil behavior set DisableDeleteNotify 0` (管理者) | 無い | 不要 |
| S | 配信の最適化の P2P | `network.idleTraffic` の Tx が大きく、`network.deliveryOptimization.uploadedBytes` が大きい | 設定で他の PC へのアップロードを止める。Windows Update は止めない | 無い。設定で戻せる | 不要 |
| S | 完全な再起動 | `machine.uptimeHours` が大きく、`machine.fastStartupEnabled` が true | 本人が `shutdown /r /t 0` で再起動する | 作業が中断する。効果は一時的なものとして示す | 要 |
| A | NIC の詳細設定 | `network.adapterAdvanced` の RSC・省電力 (EEE など)・ローミングの値と、bufferbloat・`network.ping` の悪化 | `Set-NetAdapterAdvancedProperty`・`Disable-NetAdapterRsc` (管理者) | 一時的に切断される。悪化したら自動で戻す | 不要 |
| A | IPv4 MTU | IPoE (v6 プラス・クロスパスなど) で `network.mtuIPv4.mtu` が 1500 未満 | `netsh interface ipv4 set subinterface <name> mtu=<値> store=persistent` (管理者) | 値を誤ると通信できないサイトが出る。悪化したら自動で戻す | 不要 |
| A | DNS | `network.dns.lookup.medianMs` が 50ms を超える、`network.dns.servers` の IPv4 と IPv6 でサーバが違う | 同じサーバに揃える (管理者)。VPN の DNS は変えない | 名前解決が変わる。悪化したら自動で戻す | 不要 |
| A | 入力遅延の常駐 | `input.suspiciousResidents`、`input.handleGrowth`、`input.nonNormalPriority` | 常駐のスタートアップを無効にする。不要なら本人がアンインストールする | 周辺機器の機能 (RGB、マクロ) が止まる | 次回ログオン |
| A | マルチモニタのカクつき | 本人の症状と、`machine.gpus[].currentRefreshRateHz` の不一致 | 本人が表示設定でリフレッシュレートを揃える。改善しなければ MPO を無効にする (管理者) | MPO の無効化で一部の動画再生の負荷が上がる。値を消せば戻る | MPO は要 |
| A | ページファイル | C: の `storage.volumes[].lowSpace` が true で、健全な別の SSD に空きがある。`virtualMemory.pagefile*` | ページファイルを別の SSD に移し、C: にはクラッシュダンプ用の最小限を残す (管理者) | 移した SSD が外れると起動時に警告が出る。設定を戻せる | 要 |
| A | NTFS | `virtualMemory.disableLastAccess.value` が 0、ファイル数が多くメモリに余裕があるのに `virtualMemory.memoryUsage.value` が 1 | `fsutil behavior set DisableLastAccess 1`、`MemoryUsage 2` (管理者) | 最終アクセス日時に頼るツールが誤動作する。値を戻せる | 要 |
| A | TdrDelay | `storage.gpuDriverErrors` の件数が繰り返し増えている | `HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers` の `TdrDelay` を 8〜10 にする (管理者) | GPU のハングの検出が遅れる。値を消せば戻る | 要 |
| B | ルーター・ケーブル・チャネル | `network.adapters[].linkSpeed` が 100Mbps、スループットが 85〜94Mbps で頭打ち、`network.wifi` の信号が弱い、5GHz が混んだ W52 | 本人が CAT5e 以上のケーブルへの交換、契約 (VDSL など) の確認、ルーターの配置換え、W56 への変更をする | W56 は DFS で一時的に止まることがある | 不要 |
| B | 拡張機能の整理 | `browsers.<name>.processes.extension.privateBytes`、`Preferences` の拡張機能の一覧で広告ブロッカーの重複 | 公式ストアの uBlock Origin Lite の URL と手順を示し、本人が入れ替えてサイトアクセスを「クリック時」にする | 一部のサイトで拡張機能が動かない | ブラウザの再起動 |
| B | ドライブの空き・SSD の劣化 | `storage.volumes[].lowSpace`、`storage.physicalDisks` の異常、`storage.problemDevices` の NVMe の Code 10 | 本人が不要なデータを移すか、バックアップを取ってドライブを交換する | データを失う恐れがある | 交換は要 |

## 設定を変えるとき

1. 変更するレジストリキー (`reg export`)、電源プラン (`powercfg /export`)、変更する設定の現在値を `<record-dir>\backup\` に書き出す。
2. 実行する施策だけで `<record-dir>\Apply-PCOpt.ps1`・`Verify-PCOpt.ps1`・`Rollback-PCOpt.ps1` を作り、`[System.Management.Automation.Language.Parser]::ParseFile` で構文エラーが無いことを確かめてから実行する。
3. 管理者権限が要る施策は `Apply-PCOpt.ps1` にまとめ、本人に示して管理者の PowerShell で実行してもらう。
4. ネットワークの変更は、前後でゲートウェイへの ping と外部への疎通を測り、遅延の悪化や疎通の失敗があれば `Apply-PCOpt.ps1` が自動で元の値に戻す。
5. 再起動やログオンの後に効く施策は、改善結果のページのカードに、再起動後に `Verify-PCOpt.ps1` を実行して確かめる手順を書く。戻し方には `pwsh -NoProfile -File <record-dir>\Rollback-PCOpt.ps1` の 1 行を載せる。

## 守ること

- Defender・ファイアウォール・Windows Update・その他のセキュリティ機能を無効にしない。
- 出所の分からない一括の最適化ツールを使わない。OS のサービスを止めすぎない。
- BIOS、オーバークロック、アンダーボルト、根拠の無いレジストリの変更をしない。
- 個人ファイル、ログイン情報、Cookie、パスワード、ブックマーク、IndexedDB、拡張機能のデータを消さない。拡張機能のファイルを書き換えず、公式の URL と手順を示すだけにする。
- `machine.cpu` が AMD Ryzen の X3D (動的なコアパーキング) か Intel のハイブリッド構成 (P コアと E コア) の場合、電源プランを高パフォーマンスに固定しない。
