# Browsewright Session Importer (Chrome Extension)

Capture cookies and `localStorage` from your **real browser** (residential IP, trusted device fingerprint) and import them directly into a local Browsewright auth profile in one click.

## Install (Unpacked)

1. Open `chrome://extensions/` in Chrome or Edge.
2. Enable **Developer mode**.
3. Click **Load unpacked** and choose `extensions/storagestate-importer/`.

## Usage

1. Sign in to the target website normally in this browser.
2. Click the extension icon, enter your Browsewright Runner URL (e.g. `http://127.0.0.1:8787`), and click **Connect**.
   - If authentication is enabled, sign in to Browsewright in the same browser first (or paste a session token).
3. Choose the **Project** and **Auth Profile**. Cookie domains are auto-detected from the active tab.
4. Click **Capture & Import Session**.

> The popup supports English and 简体中文 (auto-detected with a 1-click toggle). Session tokens are never stored.

## API Endpoint Used

`POST /api/auth-profiles/:profileId/import`

```json
{
  "projectId": "project_...",
  "storageStateJson": "{\"cookies\":[...],\"origins\":[...]}",
  "postLoginUrl": "https://example.com/dashboard"
}
```

---

## 简体中文说明

在你自己的真实浏览器中采集已登录站点的 Cookie 与 `localStorage`，一键导入本地 Browsewright 的登录态配置。

1. 打开 `chrome://extensions/`，开启**开发者模式**，点击**加载已解压的扩展程序**，选择 `extensions/storagestate-importer/`。
2. 在目标站点正常登录后点击插件图标，填写 Browsewright 地址（如 `http://127.0.0.1:8787`），点击**连接**。
3. 选择**项目**和**登录状态 Profile**（采集域名会自动识别），点击**采集当前页面登录态并导入**。
4. 插件支持中英自动切换与右上角一键切换，不会保存会话 Token。
