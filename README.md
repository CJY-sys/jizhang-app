# 记账 App

一款纯离线的安卓记账应用：用一句话记账，自动归类，查看账本与统计，每期把结余存进储蓄罐。核心功能不联网；AI 识别与问答是可选功能，默认关闭。

当前版本：**v2.4 (42)** · Android 8.0+（minSdk 26 / targetSdk 34）· 包名 `com.jizhang.app`

<img src="android/icon.png" width="160" alt="记账 App 图标">

## 功能

- **聊天记账**：支出、收入、多笔、中文数字、日期前缀；如 `午饭 15`、`昨天打车 18.5`、`工资 8000`。
- **快捷预设**：记账页输入栏上方固定「收入」标签，支出分类按使用频率排序（默认餐饮、人情优先）；点分类或收入后展开 5 / 10 / 20 / 30 / 50 / 100 金额档，点金额一键记账；金额模式下输入框提示会变成对应分类/收入的自然文案，也可直接输入自定义金额（如 `15`、`18.5`、`¥20`）回车记账，再点已选中的分类/收入可收回。
- **语音输入（外接 STT）**：图片按钮右侧的麦克风键；点一下录音、再点停止并识别，识别文字填入输入框（不自动发送）。兼容 OpenAI 风格 `POST /audio/transcriptions`（multipart：file + model [+ language]，解析 JSON `text`）；接口地址/模型/Key/语言在「设置 → 外接 STT 语音识别」配置，默认留空（由库主预置或用户自填），Key 只存本机、不写入备份；未配置/无权限/无麦克风/超时/空结果均有中文提示；单次最长 60 秒，切后台/离开自动停止并释放麦克风。
- **分类管理**：11 个内置大类、17 个候选大类（自带语料）、自定义大类、自加语料库；聊天中认不出时可以选类。
- **账本**：本期结余、今日可用、子账本额度、按日流水与搜索。
- **储蓄罐**：期末按净结余自动结转；支持结余转入、已有存款、取出；转账流水只读，修改后自动重新对账。
- **统计**：周 / 月 / 年 / 自定义，支出 / 收入 / 结余、环比、柱状图、日历、大类占比、Top5、收入构成、复制小结。
- **周期管理**：切换历史周期；选择周期右上角「编辑」后可删除历史周期（删除该周期流水并重新对账）。
- **可选 AI**：兼容 OpenAI 接口，支持识别难懂的话、账单问答、图片分析；需要用户自己填写接口地址、Key 与模型。
- **其他**：固定顶栏（左上角紧凑三标签组，当前页始终在组内中间槽居中高亮、左右为循环相邻页，切换/滑动时组内轮转；右侧常驻齿轮打开设置；只滑动下方内容区并支持三页循环切换）、6 套主题、深浅色与定时深色、跟手翻页与震动强度、聊天图片本地保存、JSON 完整备份 / CSV 导出。

更详细的使用方法见 [使用说明.md](使用说明.md)。

## 安装

已构建的 Android 安装包以 **`jizhang-app-v2.4.apk`**（v2.4 / versionCode 42）作为 GitHub Release 附件发布；它由构建脚本生成的 `记账.apk` 重命名而来。源码仓库按 `.gitignore` 不跟踪 `*.apk`。[下载 v2.4](https://github.com/CJY-sys/jizhang-app/releases/tag/v2.4)。

- 传到安卓手机后直接安装；首次安装需允许「安装未知来源应用」。
- 当前 APK 为 **debug 签名**，适合个人自用与测试；同签名可覆盖升级并保留数据。
- 卸载 App 会删除本地数据，换机或卸载前请先在「设置 → 数据」导出 JSON 备份。

SHA-256（v2.4 APK）：

```text
B232EDE6EF1438AC5B698DACEEB2840E9603ECCE75C9EA0903226E3E06AE0EB6
```

## 技术形态

- 原生 Android 壳：单 `MainActivity` + 系统 `WebView` 加载本地页面，无前端框架、无运行时网络依赖。
- 前端：原生 HTML / CSS / JS，`app/src/` 下的 26 个模块按文件名拼接成 `app/app.js`。
- 数据：账目与设置存 `localStorage['ledgerApp.v1']`；聊天图片存 IndexedDB（`ledgerAppMedia`）。
- AI：仅当用户开启并配置后，直接 `fetch` 用户填写的 OpenAI 兼容接口（`/v1/chat/completions`、`/v1/models`）。App 不内置模型，也没有爬虫 / 浏览器自动化引擎。
- 语音（STT）：可选外接 `POST /audio/transcriptions`（Base URL 或完整 Endpoint），默认未配置；仅点击麦克风并授权后采集，停止/切后台/离开即释放并停止；录音会发送到用户配置的 STT 服务。`STT_DEFAULT_CONFIG`（`app/src/00-boot.js`）可由库主预置默认 Endpoint / 模型 / Key；前端内置 Key 可被提取，仅适合受控场景。
- 图标：Android 自适应图标 + 多密度回退 WebP，资源在 `android/icon-res/`。

## 本地预览

需要 Node.js 20+。不装依赖也能预览：

```powershell
node tools/serve-test.js   # http://127.0.0.1:8124/ 隔离环境，可随便清数据
node tools/serve.js        # http://127.0.0.1:8123/ 正式预览，含本机真实数据
```

**调试优先用 8124**，不要清 8123 的数据。

## 测试

```powershell
npm test
```

会重新拼接 `app.js`、做语法检查，并运行纯 Node 回归（当前 **45/45**：解析器、储蓄罐对账、状态规范化、周期删除、CSV 导出、备注长度上限、聊天图片压缩、快捷预设排序与快捷记账、收入/分类收回与互切、顶栏紧凑三槽/轮转、动态 placeholder 与自定义金额解析/入账、STT 配置校验/Endpoint/请求构造/响应解析/时长大小限制/状态机、备份剔除 AI/STT Key 等）。

Playwright 端到端回归（当前 **123/123**）需要 Windows + Microsoft Edge：

```powershell
npm install
npm run serve:test          # 另开一个终端保持运行
npm run test:e2e
```

测试使用本地 mock AI 服务，不产生真实调用。截图输出在 `tests/e2e/shots/`（已在 `.gitignore` 中忽略）。

## 安卓构建

源码包不包含 JDK、Android SDK 与 `node_modules`。Windows 下用 PowerShell 打包，需要：

- Node.js 20+
- JDK 21（脚本默认路径 `tools/jdk/jdk-21.0.13.1+2`）
- Android SDK：`build-tools/35.0.0`、`platforms/android-34/android.jar`（默认放在 `tools/sdk/`）

按脚本中的路径放好工具链后：

```powershell
.\android\build.ps1
Copy-Item -LiteralPath ".\记账.apk" -Destination "$env:USERPROFILE\Desktop\记账.apk" -Force
```

脚本依次拼接前端 → 版本号自增 → 复制图标与页面资源 → aapt2 → javac → d8 → zipalign → apksigner → 校验。**改前端只改 `app/src/`，不要直接改生成物 `app/app.js`。** `android/build.ps1` 保留 UTF-8 BOM；`android/icon-res/` 是图标源，`android/res/`、`android/assets/`、`android/build/` 为构建生成目录。

## 目录结构

```text
app/                前端：index.html、style.css、生成物 app.js、图标与小猪帧资源
app/src/            26 个前端模块源文件（真正要改的地方）
android/            原生壳、Manifest、图标源、打包脚本、debug keystore
tests/              纯 Node 回归 + Playwright e2e 脚本
tools/              拼接、预览、切图等开发脚本（不含 JDK/SDK）
assets-backup/      部分原始设计素材
参考图/             早期 UI 设计参考截图
使用说明.md          面向用户的使用说明
package.json        npm scripts 与测试依赖
```

## 数据与隐私

- 默认离线，账目与设置只保存在本机；清空 App 数据或卸载会丢失未备份的数据。
- AI 默认关闭；开启后会向用户配置的服务商发送识别文本 / 图片，以及用于问答的账单摘要与最近流水。
- API Key 只存本机，JSON 备份默认剔除 Key；`android:allowBackup="false"`。
- 聊天记录最多保留 300 条、单条最长 12000 字符；备注最多 500 字符；新保存的聊天图片最长边 800 像素（优先 WebP，必要时回退 JPEG）；本地存储空间不足时会优先清理较早的聊天记录，流水不会被自动丢弃。
- 仓库内 `android/debug.keystore` 是 Android 调试签名（默认口令），**不要用于正式发布签名**。

## 许可证

本项目采用 **MIT License** 开源，详见 [LICENSE](LICENSE)。
