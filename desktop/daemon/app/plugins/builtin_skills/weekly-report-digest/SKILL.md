---
name: weekly-report-digest
title: 工作纪要与周报提炼
description: 只读扫描指定 Markdown / 文本工作纪要，自动提炼本周成果、关键进展与下周待办事项。
permission: L0
default_prompt: 请使用 $weekly-report-digest 读取工作区中的 Markdown/文本纪要文件，输出结构化周报与待办清单。
---

# 工作纪要与周报提炼（Apache-2.0）

1. 使用 L0 只读方式读取工作区或指定路径下的 `.md`、`.txt` 会议纪要与工作日志（单文件不超过 200 KB 预览上限）。
2. 按「核心产出 / 推进中事项 / 风险与阻塞 / 下周待办（含负责人与时间节点）」四段输出简洁周报。
3. 严禁虚构未在原始纪要中出现的数字、日期或结论；信息缺失处明确标注「待补充」。
