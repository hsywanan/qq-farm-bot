# 工具脚本

`tools/` 收录游戏配置、图片下载和协议抓包分析脚本。下载脚本只使用 Node.js 内置模块；协议分析脚本还会复用 `core` 的依赖、协议定义和已编译模块。

## 脚本索引

| 脚本 | 用途 |
| --- | --- |
| `download-game-config.js` | 从微信小程序 CDN 定位、下载并校验游戏 JSON 配置 |
| `check-game-config.cjs` | 比对候选配置与仓库数据，校验差异及引用 |
| `download-game-images.js` | 根据游戏配置和 Cocos manifest 下载准确的 PNG 资源 |
| `decode-latest-protocols.js` | 解码选定的 WebSocket 抓包并保留未知 protobuf 字段 |
| `decode-shop-protocols.js` | 解码神秘商人、商城列表、购买响应及相关通知 |
| `audit-qingmei-flow.js` | 按时间顺序输出青梅活动抓包的精简审计记录 |

所有命令均在仓库根目录执行。

## 发布产物验证

四种平台的可执行文件打包后，由各自的发布任务执行独立运行验证。验证会把文件复制到临时目录，从另一个工作目录启动，核对面板脚本、内置物品配置、账号接口的登录要求、同级数据目录、重启数据和内置工作进程。测试账号只写入临时目录。

Windows 本地可在仓库根目录用 CMD 验证新打包的文件。

```cmd
node tools\check-release-runtime.cjs binary core\dist\bin\Farm-Helper.exe
```

Docker 发布任务先等待 Compose 两个服务通过健康检查，再用 `node tools/check-release-runtime.cjs http 3007 --require-session-host` 核对本机面板、脚本、物品配置和登录要求，并确认面板能连到会话宿主。独立面板可省略 `--require-session-host`。该模式只发起读取请求。

### 2026-12-04 本地验收记录

| 验收项 | 已核实 | 本轮跳过 |
| --- | --- | --- |
| 以薯换福 | 实服领种、分享加价和种子到账与背包、流水一致，重新上线后仍可读回。兑换拦截了余额不足、报价变动、超限和无效数量。此前一个账号请求兑换时，服务器返回购买上限，余额和限购余量未变。Lu 用背包种子种下 18 株红薯，用库存有机化肥催熟其中 5 株并收获 120 个蜜薯。按 231 福气币的当日收购价出售 31 个，到账 7,161 福气币。兑换 1 份「化肥（1 小时）」后，福气币为 161，兑换余量由 50 减至 49，背包化肥由 3 份增至 4 份。出售与兑换金额及物品均与收支流水一致。 | — |
| 农牧场与宠物 | 实号读取了土地、牧场设施、生涯、宠物和狗粮状态。自动化测试覆盖轮养、守护和暂停期间阻止自动任务。轮养进度写入失败时保留上次成功保存的位置，恢复写入后可重新保存已确认的位置。Lu 的窝按轮养策略自动补栏 4 只鸡，游戏余额和收支流水确认扣款 8 金券。牧羊犬在白萝卜首批成熟前约 19 秒上场，首批收获约 5 秒后自动收回。单选及批量铲除 3 株未枯萎作物，剩余次数由 24 降至 21。暂停期间手动「一键全收」收获 18 块地，地块进入枯萎状态，金币与购买流水确认收获后没有买种或补种。批量铲除 18 株枯萎作物后地块全部清空，剩余次数仍为 21。测试后读回并确认原设置。 | — |

## 备份与恢复

停止面板和会话宿主后再备份。下面的命令在项目根目录运行，示例使用 CMD，备份和恢复目录要求尚未创建。

```cmd
node tools/state-backup.cjs keygen D:\Keys\farm-backup.key
set "FARM_BACKUP_KEY_FILE=D:\Keys\farm-backup.key"
node tools/state-backup.cjs create backup core/data runtime
node tools/state-backup.cjs check backup
node tools/state-backup.cjs restore backup restored-data restored-runtime
```

把示例里的数据目录和运行目录改成实际路径。密钥目录需提前存在，并与备份分开保存。新备份的文件内容和清单使用 AES-256-GCM 加密，文件名可见。应用默认生成的存储密钥随加密备份恢复。若自行通过环境变量指定了面板或微信授权密钥文件，也需要单独保存并在恢复时配置对应路径。旧版未加密备份可以在 `check` 或 `restore` 命令末尾加上 `--legacy` 读取。

## 游戏配置下载

`download-game-config.js` 用于从微信小程序当前 CDN 中定位、下载并解析以下资源：

- `ItemInfo.json`
- `Goods.json`
- `Plant.json`
- `RoleLevel.json`
- `Land.json`
- `MutantEffect.json`
- `BuffCfg.json`
- `Illustrated.json`

工具完全独立于 `core` 和 `web`，只使用 Node.js 内置模块，不参与 bot 的构建或运行。

### 使用方法

在仓库根目录运行：

```bash
node tools/download-game-config.js
```

脚本内置默认参数如下，其中反编译源码路径仅适用于原开发环境，其他环境建议显式传入：

- 反编译源码：脚本内置的原开发环境路径，建议通过 `--source` 覆盖
- 输出目录：`tools/json`

也可以显式指定路径：

```bash
node tools/download-game-config.js \
  --source "D:\path\to\wx-mini-program-source" \
  --output "D:\path\to\game-config-output"
```

查看参数说明：

```bash
node tools/download-game-config.js --help
```

### 输出边界

工具默认只写入：

```text
tools/json/ItemInfo.json
tools/json/Goods.json
tools/json/Plant.json
tools/json/RoleLevel.json
tools/json/Land.json
tools/json/MutantEffect.json
tools/json/BuffCfg.json
tools/json/Illustrated.json
tools/json/allconfig/<其他配置名>.json
```

它不会自动覆盖 `core/src/gameConfig`，也不会修改任何 `package.json` 或运行中的账号配置。需要正式更新 bot 配置时，应先人工检查新旧数据差异，再决定是否复制。

### 替换前校验

下载到单独的候选目录后，运行下列命令。目录根部和 `allconfig/` 都可以放候选表。同名表同时出现时须一致。工具会用候选表覆盖内存里的仓库配置，校验完整组合中的主键、物品引用、商店商品数量、价格、币种、限购、等级和土地升级费用，并列出新增、移除、修改的编号和发生变化的字段。共同条目发生重排时也会提示。

```cmd
node tools\check-game-config.cjs "D:\path\to\game-config-output"
```

加 `--json` 可输出机器可读报告。支持物品、商店、植物、角色等级、土地、土地等级、土地升级、变异、加成和图鉴这十张表。检查通过后再挑选需要更新的配置。配置检查只比对本地文件，活动开放时间、奖励回执及图标资源仍需分别核对。

### 解析流程

1. 在反编译源码的 `src/settings.*.json` 中读取 CDN 地址和 `mainscene` bundle 版本。
2. 下载 `mainscene` 的 Cocos bundle manifest。
3. 扫描 manifest 中全部 `config/*` 资源，解析压缩 UUID 和 import hash。代码指定的 8 项写入 `tools/json` 根目录，其余配置写入 `tools/json/allconfig`。
4. 并发下载对应的 `cc.TextAsset`。
5. 对 `text` 先进行 Base64 解码，再使用小程序当前的配置密钥循环 XOR，得到原始 UTF-8 JSON。
6. 校验指定配置的 ID、变异 `effect_name`、Plant 引用、等级连续性以及土地网格坐标唯一性。
7. 全部资源成功后才替换输出文件；失败时保留上一次成功结果。

### 常见错误

- **找不到 settings 文件**：确认 `--source` 指向反编译源码根目录，并且其下存在 `src/settings.*.json`。
- **manifest 中找不到资源**：小程序可能调整了 bundle 或资源路径，需要重新核对反编译源码。
- **Base64、UTF-8 或 JSON 解码失败**：上游可能更换了配置保护方式或密钥。
- **Plant 引用不存在**：CDN 配置可能版本不一致，工具会拒绝写出半成品。
- **Land 坐标无效或重复**：土地网格配置不完整，工具会拒绝替换旧文件。
- **请求超时或 HTTP 错误**：检查网络和 CDN 可访问性后重试。

工具成功时会输出每个资源的 URL、UUID、hash、条目数及最终目录，方便核对 CDN 版本。

## 游戏图片下载

`download-game-images.js` 读取 `ItemInfo.json` 和 `Plant.json`，从小程序当前 CDN 精确定位图片，并按配置 ID 保存为 `<id>.png`。

### 使用方法

```bash
node tools/download-game-images.js
```

脚本内置默认参数如下，其中反编译源码路径仅适用于原开发环境，其他环境建议显式传入：

- JSON 输入目录：`tools/json`
- 图片输出目录：`tools/img`
- 反编译源码：脚本内置的原开发环境路径，建议通过 `--source` 覆盖
- 下载并发：8
- 可重试次数：3

完整参数示例：

```bash
node tools/download-game-images.js \
  --input "D:\path\to\game-json" \
  --output "D:\path\to\game-images" \
  --source "D:\path\to\wx-mini-program-source" \
  --concurrency 8 \
  --retries 3
```

查看帮助：

```bash
node tools/download-game-images.js --help
```

### 图片映射规则

- `ItemInfo.icon_res` 非空时，严格使用它指向的 `cc.SpriteFrame`，再解析同组 `cc.ImageAsset`。
- `icon_res` 为空时，使用 `asset_name` 构造图片路径：有 `bundle_name` 的物品使用该 bundle 中的 `texture/<asset_name>`，例如动物资源；其余使用 `model/v4/<asset_name>_Seed`。
- 配置指定 `bundle_name` 时仅在该 bundle 内匹配，避免同名资源混用。
- `Plant.seed_id` 非空时，通过对应 Item 的 `asset_name` 获取种子图。
- `Plant.seed_id` 为空时，通过 `Plant.fruit.id` 对应 Item 的 `asset_name` 获取种子图。
- Item 与 Plant 都使用各自的 ID 作为输出文件名，例如 `20002.png`、`40002.png`、`1020002.png`。

工具会解析 Cocos bundle 的 `redirect`、`deps`、UUID 和 `versions.native`，不会根据 ID 猜 URL，不会模糊匹配，也不会用相似图片或占位图兜底。

### 准确性与部分完成

部分 Item 配置指向的资源可能已不在当前 remote bundle manifest 中。对于这类 ID：

- 不生成错误图片；
- 继续下载其他能够唯一、准确映射的图片；
- 在 `download-images-report.json` 中记录失败原因和 ID；
- 进程以非零状态结束，并显示“部分完成”。

报告会记录每个 ID 的 JSON 字段来源、manifest path、声明 bundle、redirect 链、最终 owner bundle、UUID、hash、CDN URL、PNG 尺寸、SHA-256 和输出状态。

### 文件安全

下载内容必须通过 PNG 签名、IHDR、chunk CRC、IDAT、IEND 和解压校验。非 PNG 资源不会被伪装成 `.png`。

如果输出文件已经存在：

- 与当前 CDN 内容完全相同：跳过；
- 内容不同或已有文件损坏：通过临时文件和备份安全替换；
- 下载或替换失败：保留原文件。

工具不会删除输出目录中已有的额外图片。

## 协议抓包分析

这些脚本需要先安装工作区依赖并编译后端，因为它们会加载 `protobufjs` 和 TSDK 运行时：

```bash
pnpm install
pnpm build:core
```

### 通用协议解码

```bash
pnpm -C core exec node ../tools/decode-latest-protocols.js "D:\path\to\captures"
```

脚本会读取目录中的 `.bin` WebSocket 帧，解码背包、物品使用、任务、赛季和活动操作等已选协议，同时输出无法匹配到类型的原始 protobuf 字段。

### 商城协议解码

```bash
pnpm -C core exec node ../tools/decode-shop-protocols.js "D:\path\to\captures"
```

用于核对神秘商人、商城列表、商品购买、背包变更和商城刷新通知。输出中的 `roundtrip: true` 表示消息解码后重新编码的字节与原业务 body 一致。字段说明见[商城协议文档](shop-protocols.md)。

### 青梅活动流程审计

```bash
pnpm -C core exec node ../tools/audit-qingmei-flow.js "D:\path\to\captures" "ws_202608121522"
```

脚本按文件顺序输出青梅酿酒和分享流程的关键请求、响应、错误码、活动轮次及未知字段，适合对照一次完整操作链路。

> 抓包可能包含账号凭据、网关 Token 和游戏数据。分析前应保存副本，输出或提交日志前应先清理敏感信息。
