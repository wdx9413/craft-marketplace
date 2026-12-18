import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const bin = resolve(import.meta.dirname,"../plugins/craft-context/bin");
const root = mkdtempSync(join(tmpdir(),"craft-cycle-"));
function run(args,input="") {
  const result = spawnSync(process.execPath,args,{cwd:root,input,encoding:"utf8",timeout:15000,
    env:{PATH:process.env.PATH, HOME:root, CRAFT_CTX_GLOBAL_DIR:join(root,"global"),CRAFT_TRACE_DIR:join(root,"trace")}});
  assert.equal(result.status,0,result.stderr+result.stdout);
  return JSON.parse(result.stdout);
}
const ctx = (...args)=>run([join(bin,"craft-ctx.mjs"),...args,"--json"]);
try {
  const dir = join(root,".craft","tmp");
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,"ctx-drafts.jsonl"),JSON.stringify({taskId:"A",at:new Date().toISOString(),
    evidenceId:"A-red-green",command:"node --test",file:"digest.ts",errorType:"missed_digest",
    headline:"验收时校验未跟踪文件内容摘要"}));
  const {candidateId} = ctx("distill").candidates[0];
  assert.equal(ctx("distill").candidates[0].candidateId,candidateId);
  const {entry} = ctx("promote","--candidate",candidateId,"--scope","local","--task","A",
    "--conclusion","工作区验收应对未跟踪文件内容计算摘要","--boundary","工作区指纹检查","--verify","digest test PASS");
  assert.equal(entry.trustState,"trial");
  const prompt = "未跟踪文件内容摘要";
  for (const host of ["claude","codex","antigravity"]) {
    const hook = run([join(bin,"craft-ctx-hook.mjs"),host],JSON.stringify(host === "antigravity"
      ? {hookEventName:"PreInvocation",workspacePaths:[root],lastUserInput:prompt,invocationNum:0}
      : {hook_event_name:"UserPromptSubmit",cwd:root,prompt}));
    assert.ok(JSON.stringify(hook).includes(entry.id),host+" recall");
  }
  assert.equal(ctx("show",entry.id).entry.hitCount,0);
  const {useId} = ctx("use","--task","B","--id",entry.id,"--action","check-digest");
  const feedback = ["feedback","--use-id",useId,"--task","B","--outcome","hit","--evidence-id","B-test"];
  assert.equal(ctx(...feedback).entry.hitCount,1);
  assert.equal(ctx(...feedback).skipped,true);
  const promoted = ctx("promote","--id",entry.id);
  assert.equal(promoted.entry.trustState,"active");
  assert.ok(promoted.regressionCaseDraft);
  const counter = ctx("feedback","--id",entry.id,"--task","C","--outcome","misleading","--counter-example","暂存区验收应忽略工作区变动");
  assert.equal(counter.paused,true);
  assert.ok(ctx("revoke","--id",entry.id,"--event",counter.eventId).ok);
  assert.equal(ctx("forget","--id",entry.id,"--apply").applied,true);
  assert.equal(ctx("distill").count,0);
  console.log("PASS | three host payloads, adoption, replay, promotion, counterexample, revoke, forget");
} finally { rmSync(root,{recursive:true,force:true,maxRetries:3}); }
