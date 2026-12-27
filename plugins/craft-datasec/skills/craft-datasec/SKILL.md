---
name: craft-datasec
description: Local zero-dependency sensitive text & PII redaction hook (craft-datasec) with CN/international PII rules, declarative .craft/datasec-rules*.md extensions, and TTL auto-resuming pause control. Use when configuring PII protection, checking redaction status, adding custom redaction rules, or pausing/resuming local redaction.
---

# craft-datasec

Non-blocking local sensitive text redaction hook: auto-redacts supported PreToolUse/PostToolUse payloads in place and never blocks or stops execution when a payload cannot be rewritten. By default only mobile numbers and email are checked (excluding Git SSH remotes). Extra text rules require explicit configuration. Run hook.mjs doctor for local checks. For reviewed local commands outside the host, use node bin/hook.mjs protect -- PROGRAM ARG... to withhold unsafe output. Never grant blanket execution permission to this wrapper.

## Management Commands
```bash
node "<plugin_root>/bin/hook.mjs" check --staged
node "<plugin_root>/bin/hook.mjs" check --file PATH
node "<plugin_root>/bin/hook.mjs" protect --file PATH
node "<plugin_root>/bin/hook.mjs" status [--root .]
node "<plugin_root>/bin/hook.mjs" diagnose [HOST [EVENT]]   # synthetic capability check, host execution unverified
node "<plugin_root>/bin/hook.mjs" pause [--minutes 30]   # auto-resumes after TTL
node "<plugin_root>/bin/hook.mjs" resume
```
- Built-in rules (`CRAFT_DATASEC_RULES`): `phone,email,identity,ipv4,bank,api_key,password,provider_key,jwt,private_key,chinese_name,service_400,landline,license_plate,us_ssn,iban,cn_address`.
- After user approval of the datasec-custom-rules digest, load YAML-frontmatter Markdown rules from `.craft/datasec-rules.local.md` or `.craft/datasec-rules/*.md`.

诊断与建议（按需）：`node ../../bin/craft-doctor.mjs all`；证据分析参考 `references/advice.md`（`node ../../bin/craft-datasec-advice.mjs`），不替代授权与验收。
