<p align="center">
  <img src="web/public/icon.png" width="112" height="112" alt="经典农场助手">
</p>

<h1 align="center">经典农场助手</h1>

<p align="center">
  多账号打理农场与牧场，按自己的节奏巡查、种养和照顾好友。<br>
  成熟前派宠物看护，空闲时准备旅行，把日常任务、库存与通知放到同一个面板。
</p>

<p align="center">
  <a href="https://github.com/Foch0x97/Farm-Helper/releases/latest"><strong>下载 v1.1.0</strong></a>
  &nbsp;·&nbsp; <a href="#docker-compose">Docker 部署</a>
  &nbsp;·&nbsp; <a href="docs/features.md">完整功能</a>
  &nbsp;·&nbsp; <a href="CHANGELOG.md">更新日志</a>
</p>

![经典农场助手新版农场概览，账号名为测试](docs/images/current/farm-overview.jpg)

## 功能概览

| 打理农场与牧场 | 好友与宠物 | 查看与管理 |
| --- | --- | --- |
| 按账号设置种植、养殖和施肥策略 | 偷取、帮忙、密友、分组与禁偷名单 | 背包、图鉴、收藏与收益计算 |
| 批量操作、静默时段、暂停与恢复 | 护主犬好友专属帮忙和独立巡查间隔 | 任务进度、操作记录与每日礼包 |
| 背包优先、第二优先策略、顺序轮养 | 成熟前看护、喂食、狗粮购买和宠物旅行 | 商城、稀有商店、节令与限时活动 |

微信扫码提供应用宝、腾讯电脑管家和手游助手渠道，保存授权后支持掉线重连。面板同时提供用户与卡密管理、个人多渠道通知、运行日报，以及浅色、深色和六种主题色。

详细操作、页面截图和开放条件放在[功能指南](docs/features.md)。消费、领奖与旅行等功能的实际验证范围见[使用限制](docs/feature-expansion.md)。

## 开始使用

| 运行方式 | 环境要求 |
| --- | --- |
| 独立可执行文件 | Windows x64、Linux x64、macOS Intel 或 Apple 芯片，运行机器无需另装 Node.js。 |
| Docker | Docker 与 Docker Compose v2，镜像支持 Linux amd64、arm64。 |
| 源码 | Node.js 20.19.x 或 22.12 及以上版本、pnpm 10.30.2；Git 用于获取与更新源码，Linux 管理脚本需要 Bash。 |

面板默认端口为 `3007`。首次登录、扫码、后台运行及升级步骤见[部署指南](docs/deployment.md)。

### 下载运行

从 [Releases](https://github.com/Foch0x97/Farm-Helper/releases/latest) 选择对应系统文件。Windows 下载 `Farm-Helper.exe`，双击运行后打开 `http://localhost:3007`。其他平台的启动命令见[部署指南](docs/deployment.md)。

### Docker Compose

```bash
git clone https://github.com/Foch0x97/Farm-Helper.git
cd Farm-Helper
docker compose pull
docker compose up -d --no-build
docker compose ps
```

打开 `http://服务器IP:3007`。默认镜像为 `foch0x97/farm-helper:latest`，面板与会话宿主使用同一镜像。修改 `.env` 中的 `PORT` 可调整宿主机端口。

升级沿用原 Compose 项目名、挂载目录和数据卷。固定版本、群晖迁移及从源码构建镜像见[部署与升级](docs/deployment.md#docker-更新与镜像迁移)。

### 源码运行

```bash
git clone https://github.com/Foch0x97/Farm-Helper.git
cd Farm-Helper
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

打开 `http://localhost:3007`。前后端分开开发、类型检查和构建命令见[开发参考](docs/development.md)。

## 环境变量

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `ADMIN_PORT` | `3007` | 源码与独立文件的面板端口，通过进程环境变量设置。 |
| `PORT` | `3007` | Compose 宿主机映射端口。 |
| `FARM_IMAGE` | `foch0x97/farm-helper:latest` | 两个 Compose 服务共用的镜像，可固定发布版本。 |
| `TZ` | `Asia/Shanghai` | Compose 容器时区。游戏任务时区在面板系统设置中调整。 |
| `FARM_DATA_DIR` | 见下表 | 自定义后端数据目录。 |
| `FARM_RUNTIME_DIR` | 源码默认根目录 `runtime/` | 会话与部署运行目录，迁移时和数据一起保留。 |
| `FARM_ADMIN_INITIAL_PASSWORD` | 由部署者设置 | 初始化管理员密码。 |
| `FARM_PANEL_PUBLIC_URL` | 空 | 重新登录通知使用的面板访问地址。 |
| `LOG_LEVEL` | `info` | 后端日志级别。Compose 覆盖时加入服务的 `environment`。 |

根目录 `.env` 用于 Compose 插值，本地覆盖可使用 `docker compose --env-file .env.local …`。源码与独立文件使用进程环境变量，例如 Windows CMD 的 `set ADMIN_PORT=3008`。

账号策略、静默时段、通知渠道和宠物设置见[面板配置](docs/settings.md)。镜像源码构建变量见[部署指南](docs/deployment.md#从源码构建镜像)。

## 数据与备份

| 运行方式 | 默认位置 |
| --- | --- |
| 源码 | 数据在 `core/data/`，运行状态在根目录 `runtime/`。 |
| Docker Compose | 数据、日志和运行状态分别保存在 `qq-farm-data`、`qq-farm-logs`、`qq-farm-runtime` 卷。 |
| 独立可执行文件 | 程序同级的 `data/` 与 `runtime/`。 |

迁移前停止面板与会话宿主，成套保存数据和运行目录。使用加密备份时单独保存备份密钥。具体命令见[备份与恢复](docs/tools.md#备份与恢复)。

## 项目文档

| 了解与使用 | 部署与维护 |
| --- | --- |
| [完整功能与截图](docs/features.md) · [配置指南](docs/settings.md) | [部署与升级](docs/deployment.md) · [开发参考](docs/development.md) |
| [使用限制与验证范围](docs/feature-expansion.md) | [工具与专题索引](docs/README.md) · [更新日志](CHANGELOG.md) |

---

<h2 align="center">支持项目</h2>

<p align="center"><strong>谢谢你使用经典农场助手！</strong></p>

<p align="center">
  如果它帮你省下了打理农场和牧场的时间，欢迎请我喝杯咖啡。<br>
  你的支持会用在后续的开发、测试和维护上。
</p>

<table align="center">
  <tbody>
    <tr>
      <td align="center"><a href="docs/images/sponsor/wechat-pay.jpg"><img src="docs/images/sponsor/wechat-pay.jpg" alt="微信支付捐赠二维码" width="180"></a></td>
      <td align="center"><a href="docs/images/sponsor/alipay.jpg"><img src="docs/images/sponsor/alipay.jpg" alt="支付宝捐赠二维码" width="180"></a></td>
    </tr>
  </tbody>
</table>

<p align="center">也感谢每一位点 Star、反馈问题、分享使用体验的朋友。</p>

---

<p align="center"><strong>免责声明：本项目免费提供，仅供个人学习与研究。禁止用于商业用途、付费分发、付费代挂或其他营利服务。请遵守游戏服务条款，并自行承担使用风险。</strong></p>
