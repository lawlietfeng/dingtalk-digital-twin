# 图数据库 PoC

## 测试目标

- 嵌入式运行
- 节点和关系写入
- 关系属性
- 多跳查询
- 持久化或内存模式
- Windows/MSVC 构建
- 许可和打包复杂度

## 测试数据

~~~text
Lawliet WORKS_ON 产品 A
李四 OWNS 产品 A
Lawliet WORKS_ON 项目 Atlas
李四 PARTNER_OF 项目 Atlas
~~~

## Grafeo

版本：0.6.3

运行：

~~~powershell
cargo run -p graph-db-poc --bin grafeo_poc
~~~

结果：

~~~text
product_owner: 李四 / 2026-09-01 / 0.95
issue_routing: 李四
context: 产品 A, 项目 Atlas
grafeo_poc=ok
~~~

观察：

- 纯 Rust
- 无 C/C++ 依赖
- Apache-2.0
- 支持 GQL、Cypher、Gremlin、SQL/PGQ
- 支持关系属性和多跳查询
- 支持向量、全文、混合搜索和 CDC
- 首次编译约 28 秒

## RyuGraph

版本：25.9.2

运行：

~~~powershell
cargo run -p graph-db-poc --features ryu --bin ryu_poc
~~~

结果：

~~~text
product_owner: 李四 / 2026-09-01 / 0.950000
issue_routing: 李四
ryu_poc=ok
~~~

观察：

- MIT
- 嵌入式
- Cypher
- 持久化数据库
- 需要 CMake、Ninja、MSVC
- 首次编译约 1 分 46 秒
- Windows 构建和打包链路更复杂
- 扩展机制需要额外维护

## 结论

v0.1 选择 Grafeo。

理由：

1. 纯 Rust，适合 Rust 服务端
2. 无 C/C++ 运行时依赖
3. Apache-2.0 适合公开分发
4. 支持关系属性和时间字段
5. 支持向量和全文检索，后续扩展空间好
6. Windows 构建和安装包更简单

RyuGraph 保留为备选，不作为 v0.1 主存储。

## 仍需补充的 PoC

- 时间范围查询的可表达性
- 冲突检测
- 事务和多写并发
- 备份和恢复
- 数据文件加密
- 大量节点下的查询延迟
- 主题/记忆数据实际模型压测
