# 2026-12-01 长期存储验收归档

状态：已归档
验收日期：2026-12-01
适用范围：v0.1.1 开发者预览版
方案来源：`docs/contracts/09-storage.md`

## 1. 验收结论

主人已确认长期存储改造可以验收。

本轮完成并验收：

- 每账号 SQLCipher 加密主库
- AES-256-GCM 文件级媒体加密
- 当前账号 FTS5 全文搜索
- 存储管理页和占用统计
- 媒体目录切换、阻塞式迁移和进度事件
- 清理缓存、彻底删除和来源标记
- 当前账号加密分卷导出
- 同账号增量导入
- 旧 JSON、聊天缓存、审计和明文媒体自动迁移
- 历史消息按年拆分和跨分库搜索
- 文件、语音、视频附件加密存储和任务展示
- 密钥自动解锁；首次授权后写入 `0600` 本地密钥文件，后续启动不再弹窗

## 2. 运行数据

验收时：

- 消息：169 条
- 文档：10 个
- 加密媒体：40 个，6.6 MB
- SQLCipher 主库：约 8.1 MB
- 历史年份：2025–2026
- 媒体引用：旧媒体迁移前无锚点，因此为 0；新下载媒体会建立锚点

归档时监听仍在运行，数据已增长到：

- 消息：234 条
- 文档：14 个
- 加密媒体：43 个，7.7 MB
- 媒体引用：3 个

## 3. 运行态证据

- Tauri 客户端：`127.0.0.1:5173`
- twin-service：`127.0.0.1:38080`
- 开发进程保持单客户端、单服务、单 Vite 实例
- 账号密钥文件权限为 `0600`
- 主库文件不是明文 SQLite 格式
- 媒体文件以 `LDTM1` 自定义加密容器保存

## 4. 自动检查

```sh
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo fmt --all -- --check
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo clippy --locked --workspace --all-targets -- -D warnings
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo test --locked --workspace
npm --prefix client run test
npm --prefix client run build
npm --prefix client run lint
node scripts/check-docs.mjs
```

结果：

- Rust：113 项测试通过，其中 `twin-service` 91 项
- 前端：Vitest 54 项通过
- 文档：32 份文档、102 条 API 路由通过
- 前端 lint 退出成功，仍有既有 React effect 警告

## 5. 后续边界

- 主库按年拆分仅在达到约 20 GiB 且用户确认后触发。
- 真实 DWS 文件、语音、视频附件下载继续纳入真实数据回归。
- 跨账号搜索、跨账号去重、自动备份和自动同步不属于本轮能力。

## 6. 后续任务

长期存储任务从当前待办移出，后续工作回到：

- T-01 `twin-service/main.rs` 模块拆分
- T-04 写工具统一回读和幂等
- T-05 Q1-Q10 真实数据校准
- T-06 Prompt injection 红队
- T-07 客户端体验补齐
- T-08 主题工作室
