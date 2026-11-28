# Lawliet 客户端

Tauri 2 + React 19 + TypeScript + anime.js。

```powershell
npm install
npm run dev        # 浏览器开发模式
npm run build      # 前端构建
npx tauri build --debug   # Windows 安装包（未签名）
```

## 开发热更新

不要每次重新安装。运行：

```powershell
npm run dev:hot
```

- 前端改动保存后立即热更新。
- `crates/` 后端改动会自动重建 `twin-service` 并重启开发窗口。
- 首次启动会编译，之后不需要安装。
- 使用真实本地数据；如果 38080 被旧客户端占用，脚本会先关闭旧客户端。

客户端通过回环地址连接本地 Rust 服务，默认 `http://127.0.0.1:38080`。
