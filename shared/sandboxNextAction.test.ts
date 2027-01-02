import assert from "node:assert/strict";
import test from "node:test";
import {recommendSandboxNextAction,type SandboxNextActionCandidate} from "./sandboxNextAction";
const candidate=(overrides:Partial<SandboxNextActionCandidate>={}):SandboxNextActionCandidate=>({studentId:"a",studentName:"Student A",topic:"Algebra",phase:"Structured Execution",kind:"training",booked:true,inProgress:false,completedLessons:1,coverageKeys:["situation:independent_execution"],...overrides});
test("recommends the relevant student and topic, not an irrelevant booked TPS session",()=>{
 const result=recommendSandboxNextAction({sourceAvailable:true,missingKeys:["situation:independent_execution"],candidates:[candidate({studentId:"b",phase:"Time Pressure Stability",coverageKeys:["situation:timed_pressure"]}),candidate()]});
 assert.equal(result.studentId,"a");assert.equal(result.topic,"Algebra");assert.equal(result.status,"ready");
});
test("active work takes precedence; unbooked routes are not presented as ready",()=>{
 const input={sourceAvailable:true,missingKeys:["situation:independent_execution"],candidates:[candidate({studentId:"b",inProgress:true,coverageKeys:[]}),candidate()]};
 assert.equal(recommendSandboxNextAction(input).studentId,"b");
 assert.equal(recommendSandboxNextAction({...input,candidates:[candidate({booked:false})]}).status,"booking_needed");
});
test("source gaps and no relevant route never pretend a requirement is available",()=>{
 const input={sourceAvailable:true,missingKeys:["situation:conditional"],candidates:[candidate()]};
 assert.equal(recommendSandboxNextAction(input).status,"blocked");
 assert.equal(recommendSandboxNextAction({...input,sourceAvailable:false}).status,"unavailable");
 assert.equal(recommendSandboxNextAction({...input,missingKeys:[]}).status,"complete");
});
