---
name: craft-datasec
description: Local zero-dependency sensitive text & PII redaction hook (craft-datasec) with CN/international PII rules, declarative .craft/datasec-rules*.md extensions, and TTL auto-resuming pause control. Use when configuring PII protection, checking redaction status, adding custom redaction rules, or pausing/resuming local redaction.
---

# craft-datasec

By default only mobile numbers and email are checked. Extra text rules require explicit configuration. CRAFT_DATASEC_ATTACHMENTS=on enables opaque attachment blocking. OCR and document inspection require explicit CLI flags. Run hook.mjs doctor for local checks. Actual enforcement depends on host support. A failed shell command can reach the model even when a stop was requested. Set CRAFT_DATASEC_BLOCK_SHELL=1 before starting the host to deny known shell tools while hooks are active. For reviewed local commands outside the host, use node bin/hook.mjs protect -- PROGRAM ARG... to withhold unsafe output. Never grant blanket execution permission to this wrapper.

## Management Commands
```bash
node "<plugin_root>/bin/hook.mjs" check --staged
node "<plugin_root>/bin/hook.mjs" check --file PATH
node "<plugin_root>/bin/hook.mjs" protect --file PATH
node "<plugin_root>/bin/hook.mjs" status [--root .]
node "<plugin_root>/bin/hook.mjs" pause [--minutes 30]   # auto-resumes after TTL
node "<plugin_root>/bin/hook.mjs" resume
```
- Built-in rules (`CRAFT_DATASEC_RULES`): `phone,email,identity,ipv4,bank,api_key,password,provider_key,jwt,private_key,chinese_name,service_400,landline,license_plate,us_ssn,iban,cn_address`.
- Project custom declarative rules: place YAML-frontmatter Markdown rules in `.craft/datasec-rules.local.md` or `.craft/datasec-rules/*.md`.

检查插件健康时运行 node ../../bin/craft-doctor.mjs all。配置检查不能证明宿主实际执行。设置 SC_TASK_ID 后从工作区运行同一命令查看任务联动摘要。外部统计仅用于参考，不能批准操作或替代验证。
任务有相关证据时按 references/advice.md 使用 node ../../bin/craft-datasec-advice.mjs，仅读取标准输入，不替代授权与验收。
