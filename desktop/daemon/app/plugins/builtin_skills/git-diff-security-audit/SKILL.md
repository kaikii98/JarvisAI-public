---
name: git-diff-security-audit
title: Git 改动安全自检
description: 只读读取工作区 git diff，排查硬编码密钥、高危命令拼接、路径穿越与常见回归缺陷。
permission: L0
default_prompt: 请使用 $git-diff-security-audit 对当前工作区的 git diff 进行安全自检，重点排查密钥泄露、高危命令与逻辑缺陷。
---

# Git 改动安全自检（Apache-2.0）

1. 使用 L0 只读命令获取当前工作区 `git status` 与 `git diff`（严禁执行任何修改、提交或推送操作）。
2. 逐项排查：
   - API Key / Token / 私钥 / 密码硬编码或日志明文打印；
   - `shell=True`、命令注入、未校验的路径穿越（`..`）与符号链接逃逸；
   - 永久删除（`os.remove` / `shutil.rmtree`）替代系统废纸篓的风险；
   - 空值处理、异常吞没与边界条件回归。
3. 按「高危 / 中危 / 建议」分级输出精确文件与行号位置。
