---
name: table-log-summary
title: 表格 / 日志快速摘要
description: 只读分析 CSV / JSON / 日志文件，快速输出行数统计、异常分布与核心业务指标摘要。
permission: L0
default_prompt: 请使用 $table-log-summary 读取目标 CSV / JSON / 日志文件，输出结构化异常统计与核心指标摘要。
---

# 表格 / 日志快速摘要（Apache-2.0）

1. 通过 L0 只读方式读取目标 `.csv`、`.tsv`、`.json`、`.jsonl` 或 `.log` 文件（大文件优先采样前 200 KB 并说明截断范围）。
2. 针对表格数据：统计字段列、总行数、空值率、数值极值/均值与 Top 分类分布。
3. 针对日志文件：统计 `ERROR` / `WARN` 频次、高频报错特征、时间跨度与疑似根因。
4. 仅汇报实际观测到的数据，严禁编造未打印的统计数值。
