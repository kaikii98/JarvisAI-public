---
name: downloads-organizer
title: 下载目录智能整理
description: 扫描下载目录并生成 Dry-Run 分类移动计划，经 L2 人工审批后执行批量整理并支持一键撤销。
permission: L2
default_prompt: 请使用 $downloads-organizer 扫描我的下载目录，先输出 Dry-Run 分类移动计划并等待我确认后再执行批量移动。
---

# 下载目录智能整理（Apache-2.0）

1. 先调用文件搜索/列表接口只读扫描下载目录中的待整理文件（排除正在下载的临时文件与系统隐藏文件）。
2. 按文件类型（文档、表格、图片、安装包、压缩包）与来源（微信 / 企微 / 浏览器）规划目标子目录。
3. **必须先调用 `/v1/files/batch-move/plan` 生成 Dry-Run 移动计划**，向用户展示 `源路径 -> 目标路径` 与冲突项。
4. 获得用户明确确认（L2 审批）后，再调用 `/v1/files/batch-move/apply` 执行移动，并保留 `undo_token` 以便一键撤销。
5. 严禁修改系统目录、密钥目录（`~/.ssh`、`~/.aws`）或只读归档目录，严禁永久删除文件。
