import assert from "node:assert/strict";
import test from "node:test";
import {findMergeApproval, mergeApprovalText, mergeIfBaseUnchanged, parseMergePolicies} from "../src/mergeApproval.js";
import {createAuthorizationConsumer, issueActionAuthorization} from "../src/actionAuthorization.js";

const repo="Optical-Underground/OU-State";
const policy=parseMergePolicies(JSON.stringify({
  [repo]:{base_ref:"main",no_auto_deploy:true,approver_user_ids:[123]},
})).get(repo);
const pull={head:{sha:"a".repeat(40)},base:{ref:"main",sha:"b".repeat(40)}};
const prNumber=119;
const now=Date.parse("2026-12-10T22:00:00Z");
const approval={
  id:99,user:{id:123,type:"User"},state:"APPROVED",
  commit_id:pull.head.sha,submitted_at:new Date(now-1000).toISOString(),
  body:mergeApprovalText({repo,prNumber,head:pull.head.sha,base:pull.base.sha}),
};
const find=(reviews,overrides={})=>findMergeApproval({policy,pull,reviews,repo,prNumber,actorId:456,now,...overrides});

test("configuration is opt-in and rejects unsafe or malformed entries",()=>{
  assert.equal(parseMergePolicies("").size,0);
  assert.throws(()=>parseMergePolicies("null"),/must be an object/);
  for (const input of [{base_ref:"main",approver_user_ids:[123]},
    {base_ref:"main",no_auto_deploy:true,approver_user_ids:["123"]}]) {
    assert.throws(()=>parseMergePolicies(JSON.stringify({[repo]:input})),/Invalid/);
  }
  assert.equal(find([approval],{policy:null}),null);
});
test("requires an independent, exact, fresh affirmative review",()=>{
  assert.equal(find([]),null);
  assert.equal(find([approval]),99);
  assert.equal(find([{...approval,state:"COMMENTED"}]),null);
  assert.equal(find([{...approval,user:{id:456,type:"User"}}]),null);
  assert.throws(()=>find([approval],{actorId:123}),/Bridge credential/);
  assert.equal(find([{...approval,user:{id:123,type:"Bot"}}]),null);
  assert.equal(find([{...approval,commit_id:"z".repeat(40)}]),null);
  assert.equal(find([approval],{prNumber:120}),null);
  assert.equal(find([approval],{repo:"Other/Repo"}),null);
  assert.equal(find([approval],{pull:{...pull,base:{ref:"main",sha:"c".repeat(40)}}}),null);
  assert.equal(find([approval],{pull:{...pull,base:{...pull.base,ref:"other"}}}),null);
  assert.equal(find([approval],{now:now+31*60*1000}),null);
});
test("a later dismissal or change request cancels approval",()=>{
  assert.equal(find([{...approval,id:100,state:"DISMISSED"},approval]),null);
  assert.equal(find([{...approval,id:100,state:"CHANGES_REQUESTED"},approval]),null);
  assert.equal(find([{...approval,id:100,state:"COMMENTED"},approval]),99);
});
test("merge authorization cannot be replayed within the process or used to deploy",()=>{
  const time=new Date(now), secret="test-secret";
  const token=issueActionAuthorization({secret,operation:"merge",details:{repo,prNumber,approval_review_id:99},now:time}).token;
  const consume=createAuthorizationConsumer({secret,now:()=>time});
  assert.throws(()=>consume({token,operation:"deploy"}),/scope_mismatch/);
  assert.equal(consume({token,operation:"merge"}).details.approval_review_id,99);
  assert.throws(()=>consume({token,operation:"merge"}),/already_used/);
});
test("rechecks live base immediately before using GitHub merge with the exact head",async()=>{
  const calls=[];
  let sha="moved", protectedBranch=true;
  const octokit={
    repos:{async getBranch(args){calls.push(args);return {data:{commit:{sha},protected:protectedBranch}};}},
    pulls:{async merge(args){calls.push(args);return {data:{merged:true}};}},
  };
  const input={octokit,owner:"Optical-Underground",repoName:"OU-State",prNumber,baseRef:"main",
    expectedBaseCommit:pull.base.sha,expectedHeadCommit:pull.head.sha};
  assert.equal(await mergeIfBaseUnchanged(input),null);
  assert.equal(calls.length,1);
  protectedBranch=false;
  await assert.rejects(()=>mergeIfBaseUnchanged(input),/branch protection/);
  protectedBranch=true;
  sha=pull.base.sha;
  assert.equal((await mergeIfBaseUnchanged(input)).data.merged,true);
  assert.deepEqual(calls.at(-1),{
    owner:input.owner,repo:input.repoName,pull_number:prNumber,merge_method:"merge",sha:pull.head.sha,
  });
});
