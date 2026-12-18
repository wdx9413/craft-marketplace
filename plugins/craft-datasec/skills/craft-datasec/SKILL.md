---
name: craft-datasec
description: Local zero-dependency sensitive text & PII redaction hook (craft-datasec) with CN/international PII rules, declarative .craft/datasec-rules*.md extensions, and TTL auto-resuming pause control. Use when configuring PII protection, checking redaction status, adding custom redaction rules, or pausing/resuming local redaction.
---

# craft-datasec

Only phone and email rules enabled by default. Local synchronous redaction hook protecting outbound model prompts, tool calls, and durable context writes (zero external telemetry).

## Management Commands
```bash
node "<plugin_root>/bin/hook.mjs" status [--root .]
node "<plugin_root>/bin/hook.mjs" pause [--minutes 30]   # auto-resumes after TTL
node "<plugin_root>/bin/hook.mjs" resume
```
- Built-in opt-in rules (`CRAFT_DATASEC_RULES`): `phone,email,identity,ipv4,bank,api_key,password,jwt,private_key,chinese_name,service_400,landline,license_plate,us_ssn,iban,cn_address`.
- Project custom declarative rules: place YAML-frontmatter Markdown rules in `.craft/datasec-rules.local.md` or `.craft/datasec-rules/*.md`.
