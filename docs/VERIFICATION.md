# 验证记录

更新于 2026-12-30（Asia/Shanghai），目标环境 DSH `0.4.0-rc.2`，desktop profile。

## 1. 自动化测试

测试为普通 Node.js 脚本，位于 `tests/`，不修改运行中的 DSH 或 profile 数据。临时数据写在 `tests/.tmp/`，测试结束后清理。

| 测试 | 覆盖内容 | 结果 |
|---|---|---|
| `tests/store.test.mjs` | 颜色/透明度归一化、默认状态、重启持久化、图片上传校验、引用回收、损坏文件处理、并发写入串行化 | 6/6 通过 |
| `tests/rpc.test.mjs` | Host `apply` 挂载 `/dsh-appearance-api`、状态/颜色/透明度/上传/读取/全局图/会话图 RPC、owner 权限、未知接口与非法参数 | 通过 |
| `tests/client.test.mjs` | 客户端模块加载、中英词典键一致与引用键齐全、颜色叠层数学、变量/图片 CSS 拆分与全局/单会话选择器、会话选项标识、store 乐观更新/防抖/失败回滚/双失败回滚、3 个槽位注册、样式与监听器清理 | 5/5 通过 |
| `tests/manifest.test.mjs` | 包名、engines、exports、files、patch、locale 展示元数据、SVG 图标自包含/尺寸/ID 唯一 | 通过 |

客户端逻辑测试会临时把模块内部的纯函数暴露给测试；分发文件本身只导出 `inject` 与 `apply`。

## 2. 运行中的 DSH 实测

### 安装与激活

- 首次通过插件管理器安装时，运行中的宿主进程锁定了 profile 里的原生依赖，pnpm 替换 `skia.win32-x64-msvc.node` 时返回 `ERR_PNPM_EPERM`，安装失败并自动还原 `package.json` / `pnpm-lock.yaml`。这是 Windows 上运行中宿主与 pnpm 的文件占用问题，不是插件代码错误。
- 为不中断当前会话，使用仅新增的本地 `link:` 注册将插件加入 desktop profile，并追加到 `dsh.profile.bundles`；未运行 pnpm，未修改现有依赖或 `cordis.patch.yml`。重启 DSH 后可在「插件」页确认状态，或由插件管理器重新执行一次包操作。
- `plugin_manager.list_bundles` 识别到 `@local/dsh-appearance`（version 0.1.0，enabled true，installed true）；`plugin_manager.set_plugin`（`include:dsh-appearance`, enabled true）返回 `application: applied`、`warnings: []`。

### 实时激活结果

- `cordis_inspect` Client `Slots.listSubTree("settings.section")`：occupants 包含 `{ id: "appearance", order: 5, active: true }`。
- `cordis_inspect` Client `Slots.listSubTree("shell.overlay")`：occupants 包含 `{ id: "appearance-zoom-toast", order: 1000, active: true }`。
- `cordis_inspect` Host `Config.listConfigs(name: "@local/dsh-appearance")`：列出 `include:dsh-appearance`，`patchId: "dsh-appearance"`，无 Config 声明（符合本插件无配置项的设计）。
- Host 在 `$DSH_HOME/storages/dsh_appearance/` 创建了 `images/` 与 `state.json`，默认状态为：
  `{"version":1,"revision":0,"colors":{"chat":"","sidebar":"","settings":""},"opacity":0.35,"globalImage":null,"sessionImages":{},"images":{}}`。
- 未认证探测 `POST /dsh-appearance-api/appearance/state` 返回 HTTP 401，符合 owner-only RPC 的访问控制。

## 3. 未完成 / 受限的验证

- **没有真实截图或 DOM 点击。** 因此以下只经由源码、单元测试与实时槽位注册验证，**未在真实页面肉眼确认**：
  - 「设置 → 外观」页面在浅色/深色主题下的排版、间距、文字截断、窄屏与 390 px 布局；
  - 三类背景颜色的实际渲染，以及设置页背景色的覆盖效果；
  - 上传图片后的预览、全局/单聊背景图叠层、透明度视觉效果与滚动时表现；
  - `Ctrl + 滚轮` 与 `Ctrl + 0` 的真实键盘/滚轮交互；根元素 CSS `zoom` 在各窗口尺寸下与宿主 100vh 面板、弹出层的兼容性；
  - 字号滑块修改后宿主主题的实时视觉变化、保存失败/图片失败提示的真实呈现。
- 没有在运行中的页面里实际调用 `appearance/upload` 等 RPC（需要已认证浏览器会话）；RPC 契约已在隔离临时 `DSH_HOME` 下由 `tests/rpc.test.mjs` 调用。
- 图片处理（Canvas 压缩/WebP 编码、透明通道）只经过源码审查与 `client.test.mjs` 中无效文件路径测试，未能在浏览器里实际上传 JPG/PNG/WebP。
- 安装使用手动 link 回退；重启 DSH 后建议在「插件」页确认插件状态，或由插件管理器重新执行一次包操作以让 pnpm 重新整理被失败安装触及的 `node_modules`。未改动现有 profile 依赖和用户数据。

## 4. 设计核对

- 颜色 1/2 通过 `ctx.theme.overrideTokens('@local/dsh-appearance', {...})` 覆盖 `--dsw-alias-bg-base`、`--dsw-specific-sidebar-fill`；卸载/清空颜色时释放覆盖层。
- 颜色 3 仅作用于 `[data-shortcut-modal="settings"]`，不加到全局 token。
- 图片透明度通过“背景色半透明叠在图片上方”实现：`linear-gradient(veil, veil), url(image)`，`veil` 的不透明度为 `1 - opacity`。数学上等价于图片以 `opacity` 叠在背景色上，不需要伪元素、独立层叠上下文或预合成图片。
- 全局背景图应用于带 `data-phase` 且包含主会话 `[data-conversation-content][data-conversation-variant="main"]` 的会话根；单聊背景图用 `:has([data-conversation-session="<id>"])` 覆盖，`MutationObserver` 随主会话切换更新活动会话，未单独设置时自动回退全局图。
- 聊天字号复用 `ctx.theme.setFontSize('text', px)`，持久化到 DSH 原生 `ui-theme` 设置；页面缩放单独保存在当前浏览器 `localStorage`。
- Ctrl+滚轮监听使用捕获阶段 `passive: false` 并 `preventDefault()`；`Ctrl+0` 重置 100%；缩放通过根元素 CSS `zoom` 应用。

## 5. UI/UX 独立审查

由独立子代理 `ux-reviewer` 完成代码/文案/CSS 审查（只读，未使用 CUA）。审查确认了需求覆盖、颜色与主题实现、透明度叠层数学、原生字号集成、选择器依据和基础错误 UI，同时提出以下问题；已在本轮修复并重新通过自动化测试，实时槽位仍为 active：

1. **保存失败回滚不可靠、刷新失败误报为保存失败** → store 保留最近一次已确认快照；非静默保存失败时立即回滚对应字段；只有较新版本保存失败时在确认值上回滚；`saveError` 与 `refreshError` 分离，状态徽标、告警和重试文案分别显示；新增“保存与重读同时失败”测试。
2. **设置弹窗打开时缩放提示被遮挡** → `ZoomToast` 通过标准 `useDocumentPortal` 挂到 body 的文档 portal，`z-index: 1200` 高于设置弹窗的 1000；无 portal 时回退到 `shell.overlay` 渲染。
3. **逐聊选择器混入子智能体/侧会话、同名会话难区分** → 以 `sessions.ids` 为准并始终包含当前会话；过滤 `subagent` / `side` 以及非当前空白会话；选项追加工作区目录名与短会话 ID；超过 80 条显示截断提示。
4. **每次 emit 重写含完整 base64 图片的 CSS、图片缓存只增不减、observer 高频查询** → 拆分小变量 style 与图片 URL style；拖动透明度只更新小变量 style，图片 URL 仅在图片/活动会话变化时写入；清理未引用图片缓存；MutationObserver 合并到每帧最多一次活动会话查询。
5. **设置背景色在原生卡片下可见范围小** → 插件自己的页头/卡片使用 `settings-card-*` 令牌并混合 88% 不透明度，让设置底色略微透出；颜色 3 说明同步注明；原生设置卡片保持自身表面色。
6. **“跟随主题”hex 输入直接键入被拦截** → 输入框聚焦时全选文本；跟随主题且未编辑时聚焦失焦不会误保存 fallback 颜色；3 位 hex 在失焦/回车时提交，6 位完整值实时提交。
7. **透明度归属与空状态不清** → 单聊卡片提示共用上方透明度；没有任何图片时禁用透明度滑块并提示先设置背景图。
8. **图片失败提示远离操作区、状态仍显示已保存** → 告警区固定在滚动容器顶部；图片操作失败时状态徽标显示“图片操作失败”，切换目标聊天时清除旧提示；保存与刷新错误分别展示。
9. **可访问性与视觉细节** → 胶囊元素补齐 `corner-shape: round`；低对比度告警纳入输入框 `aria-describedby`；卡片改用 DSH 原生设置卡片令牌；原始图片 >40 MB 的提示单独区分；其他内置语言回退为英文，不再只注册中英。

仍未验证（与第 3 节相同）：真实截图/DOM 点击、实际缩放布局、图片上传与全部视觉呈现。因此交付时明确标注这一点，建议在重启 DSH 后到「设置 → 外观」实际检查一遍。
