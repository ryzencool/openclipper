---
title: 给日志加上时间
author: 示例作者
published: 2026-01-02 11:04:05
description: 日志没有时间就没法排查。
site: 腾讯云开发者社区
url: https://cloud.tencent.com/developer/article/1000001
tags: 日志, go
image: https://developer.example.com/log.png
---

## 为什么

日志没有时间，就不知道**先后**。

```go
log.SetFlags(log.LstdFlags)
```

![](https://developer.example.com/log.png)

1. 改配置
2. 重启
