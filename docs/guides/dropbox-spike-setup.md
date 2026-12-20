# Dropbox 应用注册与人工授权操作手册（Phase 2B T1 Spike）

本手册用于在 **Dropbox Developer Console** 创建最小权限测试应用，并在真实桌面 Chrome 中完成 SideMemo Phase 2B T1（Dropbox API 技术验证）的人工授权与真实云端验收。

> **安全声明**：
>
> - 全程使用 OAuth 2.0 **Authorization Code + PKCE（S256）**，**不需要也不得输入或提交 App Secret**。
> - **请勿向任何人或任何自动化脚本提供 Dropbox 账号密码**；登录仅在 Dropbox 官方授权页面完成。
> - Spike 验证仅操作 App Folder 下的虚拟测试文件 `/spike/sidememo-probe.json`，绝不读取或上传任何真实本地笔记。

---

## 一、在 Dropbox Developer Console 创建测试应用

### 步骤 1：创建 Scoped Access + App Folder 应用

1. 登录 [Dropbox App Console](https://www.dropbox.com/developers/apps)（使用你的个人 Dropbox 测试账号）。
2. 点击右上角 **Create app**。
3. **Choose an API**：选择 **Scoped access**。
4. **Choose the type of access you need**：**必须选择 App folder**（仅可访问 `Dropbox/Apps/<你的应用名称>/` 目录，**严禁选择 Full Dropbox**）。
5. **Name your app**：输入唯一测试应用名称（例如 `SideMemo-Spike-Dev-<你的后缀>`）。
6. 勾选同意条款并点击 **Create app**。

### 步骤 2：配置最小 OAuth Scopes

1. 进入应用详情页，切换到顶部的 **Permissions** 标签页。
2. **仅勾选以下 3 项最小权限**（按实际 API 调用收敛）：
   - `files.metadata.read`（用于 `/2/files/get_metadata` 检查文件存在性与读取 `rev`）
   - `files.content.read`（用于 `/2/files/download` 读取与写后回读校验）
   - `files.content.write`（用于 `/2/files/create_folder_v2`、`/2/files/upload`、`/2/files/delete_v2`）
3. **不要勾选**以下非必要权限：
   - `files.metadata.write`（仅用于自定义属性模板 `property_groups`，本方案不需要）
   - `account_info.read`（OAuth Token 响应已返回 `account_id`，当前不需要读取个人资料/邮箱）
4. 点击页面底部的 **Submit** 保存权限变更。
   > 注意：Dropbox 修改 Scopes 后仅对**新签发**的 Token 生效；若修改前已授权，请先在扩展中断开连接后重新授权。

### 步骤 3：获取 App Key（公开 Client ID）

1. 切换到应用详情页的 **Settings** 标签页。
2. 在 **OAuth 2** 上方找到 **App key** 并复制。
3. **请忽略 App secret**（不需要展开、复制、输入到扩展，更禁止提交到 GitHub）。

---

## 二、加载扩展并配置精确 Redirect URI

### 步骤 1：在 Chrome 中加载生产构建产物

1. 在仓库根目录执行 `pnpm build`（产物位于 `.output/chrome-mv3/`）。
2. 打开 Chrome 地址栏输入 `chrome://extensions/`，开启右上角 **开发者模式（Developer mode）**。
3. 点击 **加载已解压的扩展程序（Load unpacked）**，选择 `.output/chrome-mv3` 目录。
4. 点击 SideMemo 扩展卡片上的 **详细信息 → 扩展程序选项**（或在侧边栏顶栏点击设置图标）打开 Options 页面。

### 步骤 2：复制扩展 Redirect URI 并写入 Dropbox Console

1. 在 Options 页面找到 **「Dropbox 技术验证」** 卡片。
2. 点击 **「复制 URI」**，复制形如：
   ```text
   https://<你的32位扩展ID>.chromiumapp.org/
   ```
   > **注意尾斜杠 `/`**：`chrome.identity.getRedirectURL()` 返回的地址末尾带有 `/`，必须**逐字符完全一致**地添加到 Dropbox Console，否则授权会报 `400 redirect_uri mismatch`。
3. 回到 Dropbox App Console → **Settings** → **OAuth 2** → **Redirect URIs**：
   - 粘贴刚才复制的 URI，点击 **Add**。

---

## 三、本地开发与 Chrome Web Store 保持稳定扩展 ID 的方法

因为 `chrome.identity.getRedirectURL()` 与 Chrome 扩展 ID 强绑定，如果不同机器或不同目录加载导致扩展 ID 变化，Dropbox 的 Redirect URI 校验就会失败。稳定扩展 ID 的标准做法如下：

1. **Chrome Web Store 发布前 / 生产阶段（推荐）**：
   - 将首次打包的 ZIP 上传至 Chrome Developer Dashboard（保存为 Draft 即可，无需立即公开）。
   - 在 Dashboard 的 **Package** 页面点击 **View public key**，复制 `-----BEGIN PUBLIC KEY-----` 与 `-----END PUBLIC KEY-----` 之间的单行 Base64 公钥。
   - 本地开发时将其配置到 `manifest.json` 的 `"key"` 字段（通过 WXT 环境变量仅在本地开发注入，发布上传 CWS 前移除 `"key"` 字段——CWS 打包会自动使用同一对密钥），即可保证本地开发与商店安装版本的扩展 ID **完全一致**。
2. **纯本地研发阶段（未创建 CWS 草稿前）**：
   - 可使用 OpenSSL 生成临时开发用 RSA 2048 密钥对，仅将 DER Base64 **公钥**写入本地 `.env` 注入 `manifest.key`（**私钥 `.pem` 严禁提交 Git**），并在 Dropbox Console 登记该开发 ID 的 Redirect URI。
   - **重要**：正式上线 CWS 时，CWS 会生成新的托管密钥对并分配正式扩展 ID，届时须将正式 ID 对应的 `https://<cws-extension-id>.chromiumapp.org/` 追加登记到 Dropbox App Console 的 Redirect URIs 列表中。

---

## 四、Dropbox 开发模式与生产发布限制说明

| 维度            | Development 模式（新建默认）                                                                                                            | Production 模式                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 最大授权用户数  | 最多 **500** 个独立 Dropbox 账号                                                                                                        | 无开发上限                                                                                               |
| 50 用户触发规则 | 当累计连接满 **50** 个独立账号后，触发 **14 天倒计时**；若未在 14 天内获批 Production，应用将**冻结新增用户授权**（已授权用户不受影响） | 长期开放新用户授权                                                                                       |
| 审核费用与流程  | 无需审核、立即可用                                                                                                                      | **免费**；在 App Console → Settings → **Apply for production** 填写用途与权限说明，审核通常 1–3 个工作日 |
| 审核关键要求    | 无                                                                                                                                      | 须与所选最小权限（App Folder + 3 个 Scopes）一致，且提供清晰的隐私与用户操作说明                         |

---

## 五、真实 Dropbox 账号人工验收清单（V01–V16）

完成上述配置后，请按以下顺序在 Options 页面的 **「Dropbox 技术验证」** 卡片中逐项操作：

1. **取消授权验证（V13）**：
   - 粘贴 App Key → 点击 **「连接 Dropbox」** → 若首次弹出 Chrome 可选权限 `identity` 确认请允许 → 在弹出的 Dropbox 授权窗口中直接点击关闭或取消。
   - **预期**：界面提示用户取消（`AUTH_CANCELLED`），保持「未连接」状态，事件日志记录失败且无任何 Token 保存。
2. **正常 PKCE 授权（V01, V02, V03）**：
   - 再次点击 **「连接 Dropbox」** → 登录 Dropbox 并点击允许授权。
   - **预期**：卡片切换为「已连接（含 Refresh Token）」，显示 Access Token 有效期（约 4 小时，不显示原文）；在 Dropbox 网页端检查 `Apps/<你的测试应用名>/` 确认仅授权应用目录。
3. **目录自动创建与读写校验（V04, V05, V06）**：
   - 依次点击 **「创建测试文件」** → **「读取测试文件」** → **「更新测试文件」**。
   - **预期**：`Dropbox/Apps/<应用名>/spike/sidememo-probe.json` 自动生成；读取显示虚拟测试笔记 JSON；更新后 `rev` 发生变化且回读校验通过；事件日志显示 HTTP `200`。
4. **rev 条件写入冲突检测（V07）**：
   - 点击 **「验证版本冲突」**。
   - **预期**：操作 A 推进版本 `rev1 → rev2`；操作 B 用旧 `rev1` 写入返回真实 **HTTP `409`**（`CONFLICT` / `path/conflict/file/`）；回读确认仍为 `rev2` 且 writer 为 `conflict-writer-A`；在 Dropbox 网页端检查 `/spike/` 目录下**仅存在 1 个 `sidememo-probe.json`**，未生成冲突副本。
5. **Refresh Token 刷新（V08）**：
   - 点击 **「刷新 Token」**。
   - **预期**：HTTP `200`，Access Token 有效期刷新顺延，事件日志不含任何 Token 原文。
6. **Chrome 完全退出重启恢复（V10）**：
   - 完全退出 Chrome（macOS 按 `Cmd + Q` 彻底退出进程）→ 重新打开 Chrome → 打开 SideMemo Options 页面。
   - **预期**：卡片仍显示「已连接」，点击 **「刷新 Token」** 与 **「读取测试文件」** 均成功。
7. **Service Worker 停止重启恢复（V11）**：
   - 在 `chrome://extensions/` 点击 SideMemo 的 Service Worker 检查器并点击 Stop（或等待休眠），回到 Options 点击 **「读取测试文件」**。
   - **预期**：连接状态与读写不受任何影响。
8. **断网与恢复（V12）**：
   - 断开系统网络（或 DevTools Network 勾选 Offline）→ 点击 **「读取测试文件」** → 预期返回 `NETWORK_ERROR` 且本地连接不丢失 → 恢复网络后再次点击 **「读取测试文件」** 恢复成功。
9. **清理文件、断开连接与远端撤销验证（V14）**：
   - 点击 **「删除测试文件」**，确认 Dropbox 网页端 `/spike/sidememo-probe.json` 已删除。
   - 点击 **「断开连接」**，确认卡片恢复「未连接」状态；同时可额外测试在 [Dropbox Connected Apps](https://www.dropbox.com/account/connected_apps) 手动撤销应用授权后，扩展执行刷新返回 `TOKEN_REVOKED` 并自动清理本地失效凭证。
