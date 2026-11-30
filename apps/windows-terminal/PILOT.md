# 蓝猫 Windows 终端试点

首批目标为 23 店中海国际店。计划选 2–3 台非营业机，覆盖 AMD 和 Intel CPU、NVIDIA 显卡和现用驱动。Windows x64，无需单独安装语言运行时。运行终端会采集本机指标并写入本地日志。接入运行有设备运维模块的试点后台后，可以在浏览器按机位查看数据和开启诊断。

## 单文件安装包

1. 超级管理员在「系统管理 → 设备运维」选择 23 店，按实际机位生成独立配对凭证。
2. 核对 `BlueCat-Terminal-Setup-x64.exe` 的 SHA-256。双击运行并通过 Windows 管理员权限提示。
3. 在安装窗口填写机位号，粘贴凭证并按 Enter。输入凭证时屏幕会隐藏字符。安装包已配置蓝猫线上 HTTPS 上报地址，自动更新默认关闭。
4. 安装窗口确认本地服务和首条本地采样后，在后台确认该机位在线。已有终端的电脑先由网管核对原配置，安装器会保护现有安装。

当前试点 EXE 未使用 Windows Authenticode 签名，可能遇到 Windows 的应用信誉提示。Win32 安装流程需在 23 店真机验收。ZIP 仍提供可配置的 PowerShell 安装和卸载脚本。

## PowerShell 安装与采样

1. 在管理机核对 ZIP 的 SHA-256。将 ZIP 解压至试点机，使用管理员 64 位 Windows PowerShell。
2. 用实际机位替换参数。如果没有运维提供的 HTTPS 或 TCP 探测端点，可省略 `-PublicProbe`。
3. 首轮测试保持默认关闭自动更新。准备好签名发布源后，再单独验收更新。

```powershell
.\Install-Pilot.ps1 -Seat '实际机位' -PublicProbe '运维指定域名:443'
Get-Service BlueCatWindowsTerminal
$root = Join-Path $env:ProgramFiles 'BlueCatWindowsTerminal'
Get-ChildItem (Join-Path $root 'telemetry') -Filter '*.jsonl' |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1 |
    ForEach-Object { Get-Content -LiteralPath $_.FullName -Tail 10 }
```

安装会先输出一次预检样本，再启动服务并等待本地样本写入。日志目录由管理员和 SYSTEM 访问。采样时间使用 UTC，采样间隔一秒，日常每 10 秒写汇总，记录最近窗口内六项曲线的均值和峰值。常规和诊断数据保留当日和前两个 UTC 日期。CPU 和流量速率需要两个采样点，首条样本可能为空。无可用计数器时相关指标为 `null`。公网探测是 TCP 连接测时，使用域名时也可能包含 DNS 解析。网关默认每 3 秒探测一次，丢包按最近 12 次探测计算。公网 TCP 探测独立运行，默认每 10 秒一次。GPU 字段取决于当前 NVIDIA 驱动，风扇百分比为驱动报告值。游戏基于本地配置中的进程名规则识别。采集输出只有命中的游戏名称。

## 对接设备运维后台

试点服务需先应用设备运维迁移，并通过 HTTPS 提供 API。使用超级管理员账号进入「系统管理 → 设备运维」，选择营业门店，填写机位号并生成配对凭证。后台仅显示一次凭证。安装命令中的机位号与后台一致，并在提示中粘贴凭证。

```powershell
.\Install-Pilot.ps1 -Seat '实际机位' -ManagementIngestUrl 'https://store.lmsdclub.cn/api/v2/device-monitor/ingest'
```

后台每 5 秒更新。凭证绑定第一次上报的设备 ID，后台支持吊销后重新配对。以前版本的已安装终端可先升级采集进程，再由管理员在受限目录中修改 `config.json` 的 `management.ingestUrl` 和 `management.token` 并重启服务。禁止将凭证写入公共无盘镜像、命令行参数或日志。管理后台和迁移已于 2026 年 11 月 30 日上线。试点机首次安装、配对后再验证真机数据。

- 常规数据继续写入 `telemetry`。远程开启 5 分钟诊断后，终端每秒保存一条采样至 `captures`，到期自动恢复。后台可以提前停止，并记录操作者。
- 网卡链路丢失、连续 3 次网关探测失败或 GPU 连续 3 个采样达到 85°C，会自动保留最多前 60 秒和约后 120 秒。单台触发间隔至少 5 分钟。门槛用于试点观察，命中代表异常信号。
- 终端 0.3 默认每 30 秒批量发送日常数据，`management.uploadSeconds` 可设为 15、30、45 或 60。心跳和命令检查每 15 秒，诊断或异常片段约每 5 秒一批。短暂断线在内存中重试。重启、长时间离线或队列超限时，后台可能缺少数据，可从本机导出 JSONL。后台留存和历史查询见 [设备遥测留存与发布](../../docs/device-telemetry-retention.md)。

## 无盘测试与验收

- 第一轮在选定机位手工安装并导出日志。记录 Windows 版本、CPU、GPU、驱动、网口协商速率，以及同一游戏运行和退出时的结果。与任务管理器和现场网络基准对照，确认终端对游戏体验的影响。
- 检查网关响应、指定公网端点、暂时断网后的采集表现。不在营业设备上执行断网或重启测试。
- 重启前记下服务状态、设备 ID 和机位配置，导出需保留的日志。重启后核对服务、ID、配置、日志和当前采集版本。当前安装位置是系统盘 Program Files。若单机回写层在重启后清除，本地安装、ID、日志和更新也会丢失。
- 无盘持久化由门店提供的无盘平台决定。第二轮需先确认试点机可用的持久化方案，再验证独立试点镜像或开机分发。镜像内应安装通用程序，设备 ID 和机位配置在客机首次启动后分别生成或下发，避免复制同一个身份。

## 自动更新发布

更新以 HTTPS 分发，客机用预置 Ed25519 公钥验签，再校验二进制大小及 SHA-256。程序只取同目录中的编号 EXE。只有本机指定维护小时内会检查及尝试更新。更新保留原版及上一个可用版本，候选至少连续写出两次样本才切换；启动失败或进程异常退出时回退，已尝试的构建编号不会再次试装。主服务程序由安装包维护，自动更新替换的是采集进程。当前维护窗口依据客机 Windows 时钟，启用前校准时间并选择非营业窗口。

在与终端分开的发布环境生成密钥，私钥放在仓库外的受控位置。发布端示例在 `apps/windows-terminal` 执行：

```bash
go run ./cmd/publish-release -generate-key -key /secure/bluecat-pilot.key
BLUECAT_VERSION=0.2.1 ./build-pilot.sh
go run ./cmd/publish-release -key /secure/bluecat-pilot.key \
  -binary dist/pilot-windows-amd64/bluecat-terminal.exe \
  -sequence 2 -version 0.2.1 -out /tmp/bluecat-pilot-release-2
```

将 `worker-2.exe` 先上传至受控 HTTPS 目录，随后发布同目录的 `pilot.json`。不同试点组可配置不同目录。安装时可传入 `-ManifestUrl`、`-UpdatePublicKey` 和 `-MaintenanceHourLocal`。已安装设备可由管理员编辑 `config.json` 并重启服务。关闭自动检查时清空清单 URL，保留公钥以继续校验当前已安装版本。待试点确认后再管理真实发布密钥和发布地址。

需要临时回到安装包版本时，备份日志并停止服务，清空清单 URL 和公钥后再启动。服务会回退到安装包版本并保留已尝试的更新序号。需要移除时，在管理员 PowerShell 中执行 `.\Uninstall-Pilot.ps1`。卸载会移除服务，保留数据目录便于复盘。

## 当前范围

本版包含 CPU、内存、开机时长、网口速率、上下行、默认 IPv4 网关 ICMP、公网 TCP、NVIDIA 指标、配置式游戏识别与本地采样。本版还包含秒级缓存、基础异常留证、门店后台六项曲线及限时远程诊断。平均 FPS、Windows 硬件事件采集、自动故障归因、壁纸和桌面消息将在后续增量开发。
