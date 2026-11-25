# Lawliet 客户端

Tauri 2 + React 19 + TypeScript + anime.js。

```powershell
npm install
npm run dev        # 浏览器开发模式
npm run build      # 前端构建
npx tauri build --debug   # Windows 安装包（未签名）
```

客户端通过回环地址连接本地 Rust 服务，默认 `http://127.0.0.1:38080`。
