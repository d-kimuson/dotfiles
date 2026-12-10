# Windows

## 計測

計測スクリプトは無い。PowerShell で次の値を集め、`ConvertTo-Json -Depth 5` で `<record-dir>/before.json` に書く。計測では設定を変えない。

| 領域 | 集める値とコマンド |
| --- | --- |
| HW・OS・ストレージ | CPU・メモリ・GPU (`Get-CimInstance Win32_Processor, Win32_ComputerSystem, Win32_VideoController`)。GPU が複数なら役割 (内蔵・外付け、どのモニタを描画しているか) も記録する。モニタの実効リフレッシュレート (`CurrentRefreshRate`。高 Hz モニタが 60Hz に落ちていないか)。最後の完全な再起動 (`Win32_OperatingSystem.LastBootUpTime` と、高速スタートアップの `HiberbootEnabled`)。全ドライブの空き (`Get-Volume`、15% 未満を警告)。TRIM (`fsutil behavior query DisableDeleteNotify`)。SMART (`Get-PhysicalDisk \| Get-StorageReliabilityCounter`)。問題のある PnP デバイス (`Get-PnpDevice -PresentOnly \| ? Status -ne OK`)。WorkingSet・Private・CPU 時間の上位プロセス (`Get-Process`)。GPU ドライバのエラー (`Get-WinEvent` で System ログの `nvlddmkm` と Display の 4101)。バッテリーの有無 (`Win32_Battery`) |
| ネットワーク | 有線か無線か、アダプタの型番・ドライバのバージョン・リンク速度 (`Get-NetAdapter`)。Wi-Fi の RSSI (dBm)・帯域・チャネル・受信/送信 PHY レート (`netsh wlan show interfaces`)。アイドル時のルーターへの ping、外部 IPv4/IPv6 への ping (`Test-Connection 1.1.1.1`、`2606:4700:4700::1111`)、DNS の応答時間 (`Resolve-DnsName -DnsOnly` を `Measure-Command` で測り、中央値と最大のスパイク)、上り/下りのスループット (`curl.exe` で大きいファイルを送受信)。大きいダウンロード中のルーター・外部への ping (bufferbloat)。アイドル時の Rx/Tx (`Get-NetAdapterStatistics` の 2 回の差分) と `Get-NetTCPConnection` の `OwningProcess` から、P2P・クラウド同期・帯域共有やプロキシの常駐・配信の最適化 (`Get-DeliveryOptimizationStatus`) を洗い出す。IPv4 MTU (`ping -f -l <size> 1.1.1.1` で断片化しない最大値)。IPv4 と IPv6 の DNS サーバの一致 (`Get-DnsClientServerAddress`)。NIC の省電力とローミング (`Get-NetAdapterPowerManagement`、`Get-NetAdapterAdvancedProperty`) |
| ブラウザ | `Win32_Process` の `CommandLine` で browser・gpu-process・renderer (タブ)・renderer (拡張機能、`--extension-process`) に分け、種類ごとの PrivateMem と WorkingSet を合計する。プロファイルの `Cache`・`Code Cache`・`GPUCache` と、`User Data` 直下の `GrShaderCache`・`ShaderCache`・`GraphiteDawnCache` の大きさ。プロファイルの `Preferences` から、メモリセーバー・バックグラウンド実行・プリロード・組み込み AI・翻訳・使用統計の設定と、拡張機能の一覧 (重い広告ブロッカーや重複) を読む |
| 入力遅延 | マウス・キーボード・マイク・ドングル・Bluetooth の `Device Parameters\EnhancedPowerManagementEnabled` (`HKLM:\SYSTEM\CurrentControlSet\Enum\USB`)。低レベルマウスフックを張る常駐 (古いマウスユーティリティ、音声ブリッジ、RGB・周辺機器の管理ツール、ゲームオーバーレイ、Nahimic) の有無。プロセスごとの `HandleCount` の 2 回の差分 (リーク)、`PriorityClass`、EcoQoS の誤適用。高 Hz・マルチモニタのカクつき (リフレッシュレートの不一致、Windows 11 の MPO) は本人が症状を訴えたときだけ調べる |
| スタートアップ | `HKCU`・`HKLM` の `Run`、スタートアップフォルダ、Microsoft 以外のスケジュールタスク (`Get-ScheduledTask`)、Microsoft 以外の自動起動サービス (`Win32_Service`)。各項目を 維持 / 要確認 / 停止推奨 に分ける |
| 仮想メモリ・NTFS | ページファイルの大きさと場所 (`Win32_PageFileSetting`、`Win32_PageFileUsage`) と C: の空き。`fsutil behavior query DisableLastAccess`・`MemoryUsage`。`$env:TEMP`・`C:\Windows\Temp`・ごみ箱から安全に解放できる量の見積もり |

- 値が揺れる計測 (ping、DNS、スループット) は 5 回以上繰り返し、中央値・最小〜最大・エラー数で記録する。
- 計測中に動いていたダウンロードや更新を記録し、数値と並べて報告する。
- 再起動で一時的に軽くなった分と、施策による恒久的な改善を混ぜない。
- `Win32_Battery` が返る (ノート PC) 場合、バッテリー消費を増やす提案 (常駐の追加、省電力の無効化) をしない。

## 自動実行

本人が承認済みの施策である。前提を満たすものだけを、承認を取らずに上から順に実行する。

Windows ではまだ承認済みの施策が無い。本人が「次回から自動実行する」にチェックした施策を、前提と一緒に足していく。

| 施策 | コマンド | 前提 |
| --- | --- | --- |

## 提案の候補

計測で該当したものだけを提案に載せる。区分の S はほぼ無リスク、A は詳細な調整、B は本人の手作業である。

| 区分 | 施策 | 調べ方 | 実行 | リスクと戻し方 | 再起動 |
| --- | --- | --- | --- | --- | --- |
| S | 宣伝・不要な常駐の無効化 | スタートアップの棚卸しで停止推奨の項目 | `Run` は `StartupApproved` で無効にし、タスクは `Disable-ScheduledTask`、サードパーティのサービスは `Set-Service -StartupType Manual`。削除しない | 常駐の機能が起動時に動かない。有効に戻せる | 次回ログオン |
| S | 一時ファイル | `$env:TEMP`・`C:\Windows\Temp` の 7 日以上前のファイル、ごみ箱 | 本人が確かめた範囲を消す | 戻せない | 不要 |
| S | ブラウザのキャッシュ | `Cache`・`Code Cache`・`GPUCache`・シェーダキャッシュの大きさ | ブラウザを終了してから、計測で挙げたキャッシュのフォルダだけを消す | 初回の表示とシェーダのコンパイルが遅くなる。自動で再生成される | 不要 |
| S | ブラウザのメモリ設定 | `Preferences` の各設定 | メモリセーバーを有効、バックグラウンド実行・プリロードを無効、使っていない組み込み AI・翻訳・使用統計を無効にする。WebGPU・ハードウェアアクセラレーション・ログインは変えない | 閉じたタブの再読み込みが増える。設定画面で戻せる | ブラウザの再起動 |
| S | USB の省電力 | 入力デバイスの `EnhancedPowerManagementEnabled` が 1 | 0 にする (管理者) | ノート PC ではバッテリー消費が少し増える。値を 1 に戻せる | デバイスの再接続 |
| S | TRIM | `DisableDeleteNotify` が 1 | `fsutil behavior set DisableDeleteNotify 0` (管理者) | 無い | 不要 |
| S | 配信の最適化の P2P | アイドル時の Tx の多くが配信の最適化である | 設定で他の PC へのアップロードを止める。Windows Update は止めない | 無い。設定で戻せる | 不要 |
| S | 完全な再起動 | `LastBootUpTime` が古く、`HiberbootEnabled` が 1 | 本人が `shutdown /r /t 0` で再起動する | 作業が中断する。効果は一時的なものとして報告する | 要 |
| A | NIC の詳細設定 | RSC・省電力 (EEE など)・ローミングの値と、bufferbloat・ping の悪化 | `Set-NetAdapterAdvancedProperty`・`Disable-NetAdapterRsc` (管理者)。ネットワークの変更の手順に従う | 一時的に切断される。悪化したら自動で戻す | 不要 |
| A | IPv4 MTU | IPoE (v6 プラス・クロスパスなど) で 1472 バイトが断片化する | `netsh interface ipv4 set subinterface <name> mtu=<値> store=persistent` (管理者)。ネットワークの変更の手順に従う | 値を誤ると通信できないサイトが出る。悪化したら自動で戻す | 不要 |
| A | DNS の不一致 | IPv4 と IPv6 で DNS サーバが違う | 同じサーバに揃える (管理者)。ネットワークの変更の手順に従う | 名前解決が変わる。悪化したら自動で戻す | 不要 |
| A | 入力遅延の常駐 | フックを張る常駐、`HandleCount` の増加、`PriorityClass`・EcoQoS の誤り | 常駐のスタートアップを無効にする。不要なら本人がアンインストールする | 周辺機器の機能 (RGB、マクロ) が止まる | 次回ログオン |
| A | マルチモニタのカクつき | 本人の症状と、リフレッシュレートの不一致 | 本人が表示設定でリフレッシュレートを揃える。改善しなければ MPO を無効にする (管理者) | MPO の無効化で一部の動画再生の負荷が上がる。値を消せば戻る | MPO は要 |
| A | ページファイル | C: の空きが少なく、健全な別の SSD に空きがある | ページファイルを別の SSD に移し、C: にはクラッシュダンプ用の最小限を残す (管理者) | 移した SSD が外れると起動時に警告が出る。設定を戻せる | 要 |
| A | NTFS | `DisableLastAccess` が 0、ファイル数が多くメモリに余裕があるのに `MemoryUsage` が 1 | `fsutil behavior set DisableLastAccess 1`、`MemoryUsage 2` (管理者) | 最終アクセス日時に頼るツールが誤動作する。値を戻せる | 要 |
| A | TdrDelay | `nvlddmkm` のエラーや Display の 4101 が繰り返し記録されている | `HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers` の `TdrDelay` を 8〜10 にする (管理者) | GPU のハングの検出が遅れる。値を消せば戻る | 要 |
| B | ルーター・ケーブル・チャネル | リンク速度が 100Mbps、スループットが 85〜94Mbps で頭打ち、RSSI が弱い、5GHz が混んだ W52 | 本人が CAT5e 以上のケーブルへの交換、契約 (VDSL など) の確認、ルーターの配置換え、W56 への変更をする | W56 は DFS で一時的に止まることがある | 不要 |
| B | 拡張機能の整理 | 拡張機能の renderer の PrivateMem、広告ブロッカーの重複 | 公式ストアの uBlock Origin Lite の URL と手順を示し、本人が入れ替えてサイトアクセスを「クリック時」にする | 一部のサイトで拡張機能が動かない | ブラウザの再起動 |
| B | ドライブの空き・SSD の劣化 | 空きが 15% 未満、SMART の異常、NVMe の Code 10 | 本人が不要なデータを移すか、バックアップを取ってドライブを交換する | データを失う恐れがある | 交換は要 |

## 設定を変えるときの手順

1. `%USERPROFILE%\PCOpt-Backup\<yyyymmdd-HHmmss>\` に `before.json`、変更するレジストリキー (`reg export`)、電源プラン (`powercfg /export`)、変更する設定の現在値を保存する。
2. 承認された施策だけで `Apply-PCOpt.ps1`・`Verify-PCOpt.ps1`・`Rollback-PCOpt.ps1` を作り、`[System.Management.Automation.Language.Parser]::ParseFile` で構文エラーが無いことを確かめてから実行する。
3. 管理者権限が要る施策は 1 つのスクリプトにまとめ、本人に示して管理者の PowerShell で実行してもらう。
4. ネットワークの変更は、前後でゲートウェイへの ping と外部への疎通を測り、遅延の悪化や疎通の失敗があればスクリプトが自動で元の値に戻す。
5. 結果は前後の比較、すぐ効く施策と再起動後に効く施策 (確かめる `Verify-PCOpt.ps1` の項目つき)、ソフトウェアの調整で届く上限と残るハードウェア・回線の制約、`Rollback-PCOpt.ps1` 1 本で戻す方法を報告する。

## 守ること

- 初回は計測と提案だけを行い、何も変えない。
- Defender・ファイアウォール・Windows Update・その他のセキュリティ機能を無効にしない。
- 出所の分からない一括の最適化ツールを使わない。OS のサービスを止めすぎない。
- BIOS、オーバークロック、アンダーボルト、根拠の無いレジストリの変更をしない。
- 個人ファイル、ログイン情報、Cookie、パスワード、ブックマーク、IndexedDB、拡張機能のデータを消さない。拡張機能のファイルを書き換えず、公式の URL と手順を示すだけにする。
- ノート PC では省電力を強制的に無効にしない。
- CPU が AMD Ryzen の X3D (動的なコアパーキング) か Intel のハイブリッド構成 (P コアと E コア) の場合、電源プランを高パフォーマンスに固定しない。
