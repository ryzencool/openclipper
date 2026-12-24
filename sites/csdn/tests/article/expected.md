---
title: 用两个栈实现队列
author: 示例博主
published: 2026-01-02 11:04
description: 思路 一个栈只管进，另一个只管出，out 空了才把 in 倒过去。 cpp int pop() { if (out.empty()) move(); return take(out); } | 操作 | 均摊 | | --- | --- | | push | O(1) | | pop | O(1) |
site: CSDN
url: https://blog.csdn.net/example/article/details/100000001
tags: 算法, 数据结构, c++
---

## 思路

一个栈只管进，另一个只管出，`out` 空了才把 `in` 倒过去。

```cpp
int pop() {
  if (out.empty()) move();
  return take(out);
}
```


| 操作 | 均摊 |
| --- | --- |
| push | O(1) |
| pop | O(1) |
