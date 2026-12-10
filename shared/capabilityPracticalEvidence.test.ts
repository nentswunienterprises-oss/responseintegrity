import test from "node:test";
import assert from "node:assert/strict";
import {
 ACTIVE_CAPABILITY_PRACTICAL_PROOFS,
 CAPABILITY_PRACTICAL_PROOFS,
 deriveCapabilityPracticalReview,
 getCapabilityPracticalProofDefinition,
 validateCapabilityPracticalRubric,
 type CapabilityPracticalCriterionReviewInput,
} from "./capabilityPracticalEvidence";

test("legacy case-based definitions retain valid competency and integrity-boundary lineage",()=>{
 assert.deepEqual(CAPABILITY_PRACTICAL_PROOFS.map(p=>p.key),["prepare","execute","evidence"]);
 assert.deepEqual(CAPABILITY_PRACTICAL_PROOFS.map(p=>[p.key,p.version,p.reviewRubric.version]),[
  ["prepare",2,2],["execute",3,3],["evidence",2,2],
 ]);
 for(const proof of CAPABILITY_PRACTICAL_PROOFS) {
  assert.ok(validateCapabilityPracticalRubric(proof.reviewRubric));
  assert.ok(proof.reviewRubric.criteria.length>=5);
 }
 const execute=CAPABILITY_PRACTICAL_PROOFS[1];
 assert.equal(execute.version,3);
 assert.equal(execute.reviewRubric.version,3);
 assert.ok(execute.mustShow.some(x=>x.includes("system")||x.includes("turn")));
 assert.ok(execute.reviewRubric.criteria.some(c=>c.key==="adaptive_turn_integrity"));
 assert.ok(execute.reviewRubric.criteria.some(c=>c.key==="adaptive_evidence_truthfulness"&&c.criticalOnFail));
});

test("new Practicals issue one versioned Service Readiness walkthrough",()=>{
 assert.deepEqual(ACTIVE_CAPABILITY_PRACTICAL_PROOFS.map(p=>[p.key,p.version]),[["service_readiness",1]]);
 const proof=getCapabilityPracticalProofDefinition("service_readiness");
 assert.ok(proof);
 assert.equal(proof.title,"Service Readiness Practical");
 assert.equal(proof.requiredArtifactTypes.includes("screen_video"),true);
 assert.equal(proof.realStudentDataAllowed,false);
 assert.ok(validateCapabilityPracticalRubric(proof.reviewRubric));
 for(const required of ["neutral topic placement","TPS timing baseline","Vocabulary","Method","Reason","Diagnosis","Training"])
  assert.ok(proof.mustShow.some(item=>item.toLowerCase().includes(required.toLowerCase())),`missing ${required}`);
 assert.ok(proof.reviewRubric.criteria.some(c=>c.key==="pre_session_preparation"&&c.observableStandard.includes("learner background")));
});

test("Service Readiness requires every criterion and keeps integrity failures critical",()=>{
 const proof=getCapabilityPracticalProofDefinition("service_readiness")!;
 const clear:CapabilityPracticalCriterionReviewInput[]=proof.reviewRubric.criteria.map(c=>({criterionKey:c.key,judgment:"clear"}));
 assert.equal(deriveCapabilityPracticalReview(proof.reviewRubric,clear).outcome,"approved");
 const weakness=proof.reviewRubric.criteria.find(c=>!c.criticalOnFail)!;
 assert.equal(deriveCapabilityPracticalReview(proof.reviewRubric,clear.map(c=>c.criterionKey===weakness.key
  ?{...c,judgment:"partial" as const,evidenceNote:"The recording omitted an observable element of this service readiness standard."}:c)).outcome,"repeat_required");
 const critical=proof.reviewRubric.criteria.find(c=>c.criticalOnFail)!;
 assert.equal(deriveCapabilityPracticalReview(proof.reviewRubric,clear.map(c=>c.criterionKey===critical.key
  ?{...c,judgment:"fail" as const,evidenceNote:"The recording shows assistance being recorded as independent evidence."}:c)).outcome,"integrity_review");
});

test("human judges all criteria, system derives outcome; ordinary weaknesses require repeat",()=>{
 const proof=CAPABILITY_PRACTICAL_PROOFS[1];
 const clear:CapabilityPracticalCriterionReviewInput[]=proof.reviewRubric.criteria.map(c=>({criterionKey:c.key,judgment:"clear"}));
 assert.equal(deriveCapabilityPracticalReview(proof.reviewRubric,clear).outcome,"approved");
 const ordinary=proof.reviewRubric.criteria.find(c=>!c.criticalOnFail)!;
 const weakness=clear.map(c=>c.criterionKey===ordinary.key
  ? {...c,judgment:"partial" as const,evidenceNote:"The recorded action did not fully preserve the specified condition."}
  : c);
 const review=deriveCapabilityPracticalReview(proof.reviewRubric,weakness);
 assert.equal(review.outcome,"repeat_required");
 assert.equal(review.partialCount,1);
 assert.equal(review.criticalFailCount,0);
});

test("a critical failure cannot be averaged into an ordinary repeat or approval",()=>{
 const proof=CAPABILITY_PRACTICAL_PROOFS[1];
 const critical=proof.reviewRubric.criteria.find(c=>c.criticalOnFail)!;
 const judgments:CapabilityPracticalCriterionReviewInput[]=proof.reviewRubric.criteria.map(c=>({
  criterionKey:c.key,judgment:c.key===critical.key?"fail":"clear",
  ...(c.key===critical.key?{evidenceNote:"The recorded evidence contradicted a critical RI integrity boundary."}:{}),
 }));
 const outcome=deriveCapabilityPracticalReview(proof.reviewRubric,judgments);
 assert.equal(outcome.outcome,"integrity_review");
 assert.equal(outcome.criticalFailCount,1);
 assert.deepEqual(outcome.criticalFailCriterionKeys,[critical.key]);
});

test("missing, duplicate or unsupported judgments fail closed",()=>{
 const proof=CAPABILITY_PRACTICAL_PROOFS[1];
 const clear:CapabilityPracticalCriterionReviewInput[]=proof.reviewRubric.criteria.map(c=>({criterionKey:c.key,judgment:"clear"}));
 assert.throws(()=>deriveCapabilityPracticalReview(proof.reviewRubric,clear.slice(1)),/Expected/);
 assert.throws(()=>deriveCapabilityPracticalReview(proof.reviewRubric,[...clear.slice(0,-1),clear[0]]),/Duplicate/);
 const first=proof.reviewRubric.criteria[0].key;
 assert.throws(()=>deriveCapabilityPracticalReview(proof.reviewRubric,
   clear.map(c=>c.criterionKey===first?{...c,judgment:"fail",evidenceNote:"short"}:c)),/20/);
});
