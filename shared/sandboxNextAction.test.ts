import assert from "node:assert/strict";
import test from "node:test";
import {recommendSandboxNextAction,recommendSandboxGraduationAction,type SandboxNextActionCandidate} from "./sandboxNextAction";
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

test("final run recommends a missing clean phase rather than an available but already credited phase",()=>{
 const input={sourceAvailable:true,activated:true,qualificationReady:false,phaseCounts:{"Structured Execution":2,"Time Pressure Stability":2},phaseMinimums:{"Clarity":2,"Structured Execution":2,"Controlled Discomfort":2,"Time Pressure Stability":2},qualificationReason:"Phase repetition incomplete"};
 const clarity=candidate({studentId:"clarity",phase:"Clarity",booked:false});
 const stable=candidate({studentId:"stable",phase:"Time Pressure Stability"});
 assert.equal(recommendSandboxGraduationAction({...input,candidates:[stable,clarity]}).studentId,"clarity");
 assert.equal(recommendSandboxGraduationAction({...input,candidates:[stable,clarity]}).status,"booking_needed");
 assert.equal(recommendSandboxGraduationAction({...input,candidates:[stable]}).status,"blocked");
 assert.equal(recommendSandboxGraduationAction({...input,candidates:[{...stable,inProgress:true},clarity]}).studentId,"stable");
 const advance=recommendSandboxGraduationAction({...input,candidates:[candidate()]});
 assert.match(advance.reason,/may develop/);
 assert.equal(recommendSandboxGraduationAction({...input,activated:false,candidates:[clarity]}).status,"unavailable");
 assert.equal(recommendSandboxGraduationAction({...input,qualificationReady:true,candidates:[]}).status,"complete");
});

test("earlier-phase development is honest and loses priority to a direct opportunity",()=>{
 const earlier=candidate({studentId:"earlier",phase:"Clarity",coverageKeys:[],developmentPathKeys:["situation:independent_execution"],booked:true});
 const direct=candidate({studentId:"direct",booked:false});
 const input={sourceAvailable:true,missingKeys:["situation:independent_execution"]};
 assert.equal(recommendSandboxNextAction({...input,candidates:[earlier,direct]}).studentId,"direct");
 const fallback=recommendSandboxNextAction({...input,candidates:[earlier]});
 assert.match(fallback.reason,/not a current credit opportunity/);
 assert.deepEqual(fallback.coverageKeys,[]);
});
