import assert from 'node:assert/strict';
import test from 'node:test';
import { SANDBOX_DEVELOPMENT_PLAN_V1 as marker, SANDBOX_RECOVERY_CONTINUATION_V1, SANDBOX_VISIBLE_TRAINING_TIMING_V1, advanceSandboxDevelopment, hasSandboxDevelopmentPlan, migrateSandboxDevelopmentTags, migrateSandboxRecoveryContinuationTags, shouldMigrateSandboxDevelopmentTags, sandboxDevelopmentLessons, isSandboxDevelopmentPlanEligible, sandboxPrerequisiteRosterCapacity, sandboxPrerequisiteAllocationPreference, sandboxDevelopmentRecoveryLesson } from './sandboxDevelopmentPlan';
import { resolveSandboxBehaviorProfile, SANDBOX_BEHAVIOR_PROFILE_IDS_V1, selectSandboxBehaviorProfileSeed } from './sandboxBehaviorProfiles';
import { selectSandboxOutcome, evaluateSandboxCompletedSession, nextSandboxContinuityState, compareSandboxTurn, type SandboxOutcomeDefinition, type SandboxCompletedTurn } from './sandboxEnvironment';
import { getDrillSchemaDefinition, getFieldDefinitionsForRep, getEvidenceSelectionIdentity, resolveEvidenceSelection } from './responseIntegrityDrillRegistry';
import { type TopicPhase } from './topicConditioningEngine';
import { DIAGNOSIS_PROBES, evaluateEvidenceCompleteDiagnosis, type DiagnosisProbeId } from './evidenceCompleteDiagnosis';
import { DIAGNOSIS_OBSERVATION_MATRIX } from './diagnosisObservationMatrix';
import { buildSandboxDiagnosisProbeResult, rebuildSandboxDiagnosisState, selectSandboxDiagnosisOutcome, type SandboxDiagnosisOutcomeDefinition } from './sandboxDiagnosisEnvironment';

// Public observation-contract fixtures only: no private bank content or seeds.
const phases: TopicPhase[] = ['Clarity','Structured Execution','Controlled Discomfort','Time Pressure Stability'];
const classes = ['supported','near_stable','conditional','breakdown'] as const;
const seedFor = (profile: string) => {
 for(let i=0;i<10000;i++) if(resolveSandboxBehaviorProfile(`development-test-${i}`)===profile) return `development-test-${i}`;
 throw new Error('Missing generic profile seed');
};
function outcomesFor(phase: TopicPhase, setId: string, rep: number): SandboxOutcomeDefinition[] {
 const schema=getDrillSchemaDefinition('training',phase),set=schema.sets.find(s=>s.setId===setId)!;
 return classes.map((cls,i)=>({key:`${setId}.rep_${rep}.pattern_${[1,2,3,5][i]}`,version:1,phase,setId,repNumber:rep,
  studentBehavior:'Generic public-contract test response.',trajectoryClass:cls,weight:1,
  canonicalPrerequisiteSentinel:'held',
  canonicalObservations:Object.fromEntries(getFieldDefinitionsForRep(set,rep-1).map(field=>{
   const index=field.optionLabels!.findIndex((_,index)=>{
    const identity=getEvidenceSelectionIdentity({mode:'training',phase,setName:set.setName,repIndex:rep-1,fieldKey:field.fieldKey,optionIndex:index})!;
    return resolveEvidenceSelection({mode:'training',phase,setId,repIndex:rep-1,fieldKey:field.fieldKey,optionId:identity.optionId,schemaVersion:schema.schemaVersion})?.evidenceClass===cls;
   });
   assert.ok(index>=0,`${phase} ${field.fieldKey} ${cls}`);
   const id=getEvidenceSelectionIdentity({mode:'training',phase,setName:set.setName,repIndex:rep-1,fieldKey:field.fieldKey,optionIndex:index})!;
   return [field.fieldKey,{optionId:id.optionId,evidenceStatus:'observed' as const}];
  })),
 }));
}
function runLesson(input:{seed:string; phase:TopicPhase; state:any; tags:string[]; previous:any; session:number; sequence:number}) {
 let {tags,previous,sequence}=input; const turns:SandboxCompletedTurn[]=[];
 const sets=getDrillSchemaDefinition('training',input.phase).sets.filter(s=>!s.modelingOnly);
 const count=sets.reduce((n,s)=>n+s.reps,0);
 for(const set of sets) for(let rep=1;rep<=set.reps;rep++) {
  const outcome=selectSandboxOutcome({seed:input.seed,outcomes:outcomesFor(input.phase,set.setId,rep),context:{
   behaviorModelVersion:2,canonicalPhase:input.phase,canonicalStability:input.state.stability,prescribedPhase:input.phase,
   setId:set.setId,repNumber:rep,sequenceNumber:++sequence,previousTrajectoryClass:previous,continuityTags:tags,
   developmentTopicKey:'test topic',developmentRepIndex:turns.length,earliestUnsupportedCapability:'observation_integrity',
  }});
  const turn:SandboxCompletedTurn={sequenceNumber:sequence,sessionNumber:input.session,phase:input.phase,setId:set.setId,repNumber:rep,
   outcome,actualInterventionEvent:'none',recordedInterventionEvent:'none',conditionConformed:true,
   specialistObservations:structuredClone(outcome.canonicalObservations),specialistPrerequisiteSentinel:'held'};
  turns.push(turn); previous=outcome.trajectoryClass;
  tags=nextSandboxContinuityState({currentTags:tags,outcome}).continuityTags;
  tags=advanceSandboxDevelopment({tags,topic:'test topic',phase:input.phase,conditionKept:true,lessonCompleted:turns.length===count});
 }
 const result=evaluateSandboxCompletedSession({phase:input.phase,canonicalPreviousStability:input.state.stability,
  specialistPreviousStability:input.state.stability,canonicalPreviousProgressionAuthority:input.state.progressionAuthority,
  specialistPreviousProgressionAuthority:input.state.progressionAuthority,turns,priorCompletedSessions:input.session-1,priorTracksDiverged:false});
 return {tags,previous,sequence,result,turns};
}

test('all six profiles reach each subsequent phase through the unchanged evaluator',()=>{
 for(const profile of SANDBOX_BEHAVIOR_PROFILE_IDS_V1) {
  let tags=[marker],previous:any=null,sequence=0,session=0;
  for(const phase of phases) {
   let state:any={phase,stability:'Low',progressionAuthority:'building'}; let reached=false;
   for(let lesson=0;lesson<6;lesson++) {
    const run=runLesson({seed:seedFor(profile),phase,state,tags,previous,sequence,session:++session});
    ({tags,previous,sequence}=run);state=run.result.canonicalNext;
    assert.equal(run.result.systemOutcomeMatched,true);
    assert.equal(run.result.canonicalRoute.route,'normal_training');
    if(state.phase!==phase || state.progressionAuthority==='transfer_maintenance'){reached=true;break;}
   }
   assert.ok(reached,`${profile} must develop through ${phase}, got ${JSON.stringify(state)}`);
  }
 }
});

test('Recovery coverage routes only to the existing fast-recovery challenge arc',()=>{
 const seed=seedFor('fast_recovery');
 assert.equal(sandboxDevelopmentRecoveryLesson({seed,completedLessons:0}),true);
 assert.equal(sandboxDevelopmentRecoveryLesson({seed,completedLessons:6}),true);
 assert.equal(sandboxDevelopmentRecoveryLesson({seed,completedLessons:1}),false);
 assert.equal(sandboxDevelopmentRecoveryLesson({seed:seedFor('quietly_strong'),completedLessons:0}),false);
 const run=runLesson({seed,phase:'Time Pressure Stability',state:{phase:'Time Pressure Stability',stability:'Low',progressionAuthority:'building'},tags:[marker],previous:null,sequence:0,session:1});
 assert.deepEqual(run.turns.slice(0,3).map(turn=>turn.outcome.trajectoryClass),['breakdown','near_stable','supported']);
 assert.equal(run.result.systemOutcomeMatched,true);
});

test('12 fresh six-profile rosters can progress sequentially through all four phases',()=>{
 // Isolated engine regression with an accurate observer and public-contract
 // scenes. This does not claim native browser or deployed-bank acceptance.
 for(let account=0;account<12;account++) {
 const seeds:string[]=[];
 for(let learner=0;learner<6;learner++) {
  const seed=selectSandboxBehaviorProfileSeed({baseSeed:`fresh-account-${account}-learner-${learner}`,
   existingSeeds:seeds,preferredProfiles:sandboxPrerequisiteAllocationPreference({activeSeeds:seeds})});
  seeds.push(seed);
 }
 assert.equal(new Set(seeds.map(resolveSandboxBehaviorProfile)).size,6);
 assert.equal(sandboxPrerequisiteRosterCapacity({activeSeeds:seeds,uninitializedStudents:0}),'established');
 const initialSeeds=[...seeds];
 for(const seed of seeds) {
  const profile=resolveSandboxBehaviorProfile(seed);
  let tags=[marker],previous:any=null,sequence=0,session=0;
  let state:any={phase:'Clarity',stability:'Low',progressionAuthority:'building'};
  const phasesReached=new Set<TopicPhase>();
  for(let lesson=0;lesson<40 && state.progressionAuthority!=='transfer_maintenance';lesson++) {
   const phase=state.phase as TopicPhase;
   phasesReached.add(phase);
   const run=runLesson({seed,phase,state,tags,previous,session:++session,sequence});
   ({tags,previous,sequence}=run);
   assert.equal(run.result.systemOutcomeMatched,true,`${profile} session ${session}`);
   assert.equal(run.result.canonicalRoute.route,'normal_training',`${profile} session ${session}`);
   state=run.result.canonicalNext;
  }
  assert.deepEqual([...phasesReached],phases);
  assert.equal(state.phase,'Time Pressure Stability',`${profile} must reach the final phase`);
  assert.equal(state.progressionAuthority,'transfer_maintenance',`${profile} must complete final-phase exit confirmation`);
 }
 assert.deepEqual(seeds,initialSeeds,'Progression must not reseed existing learners');
 }
});

test('the accepted V4 adaptive curriculum is eligible in Production while historical banks remain pinned',()=>{
 assert.equal(isSandboxDevelopmentPlanEligible({bankKey:'sandbox_stateful_environment',bankVersion:4,behaviorModelVersion:2}),true);
 assert.equal(isSandboxDevelopmentPlanEligible({bankKey:'sandbox_stateful_environment',bankVersion:1,behaviorModelVersion:2}),false);
 assert.equal(isSandboxDevelopmentPlanEligible({bankKey:'sandbox_stateful_environment',bankVersion:5,behaviorModelVersion:2}),false);
 assert.equal(isSandboxDevelopmentPlanEligible({bankKey:'other_environment',bankVersion:4,behaviorModelVersion:2}),false);
 assert.equal(isSandboxDevelopmentPlanEligible({bankKey:'sandbox_stateful_environment',bankVersion:4,behaviorModelVersion:1}),false);
});

test('weakness is phase-specific, recoverable and independent of seed luck or key names',()=>{
 for(const profile of ['pressure_fragile','reassurance_seeker']) for(let seedIndex=0;seedIndex<25;seedIndex++) {
  const seed=selectSandboxBehaviorProfileSeed({baseSeed:`case-${seedIndex}`,existingSeeds:[],preferredProfiles:[profile as any]});
  const phase:TopicPhase=profile==='pressure_fragile'?'Time Pressure Stability':'Structured Execution';
  const set=getDrillSchemaDefinition('training',phase).sets.find(s=>!s.modelingOnly)!;
  const matrix=outcomesFor(phase,set.setId,1);
  for(const renamed of [false,true]) {
   const outcome=selectSandboxOutcome({seed,outcomes:matrix.map((o,i)=>({...o,key:renamed?`unrelated-name-${i}`:o.key})),context:{
    canonicalPhase:phase,canonicalStability:'Low',prescribedPhase:phase,setId:set.setId,repNumber:1,sequenceNumber:1,
    behaviorModelVersion:2,continuityTags:[marker],developmentTopicKey:'test topic',developmentRepIndex:0,
   }});
   assert.equal(outcome.trajectoryClass,'conditional');
  }
 }
});

test('incomplete or contaminated delivery cannot accumulate learning; topics remain isolated',()=>{
 let tags=[marker];
 tags=advanceSandboxDevelopment({tags,topic:'A',phase:'Clarity',conditionKept:false,lessonCompleted:false});
 assert.equal(sandboxDevelopmentLessons(tags,'A','Clarity'),0);
 tags=advanceSandboxDevelopment({tags,topic:'A',phase:'Clarity',conditionKept:true,lessonCompleted:true});
 assert.equal(sandboxDevelopmentLessons(tags,'A','Clarity'),0);
 tags=advanceSandboxDevelopment({tags,topic:'A',phase:'Clarity',conditionKept:true,lessonCompleted:true});
 assert.equal(sandboxDevelopmentLessons(tags,'A','Clarity'),1);
 assert.equal(sandboxDevelopmentLessons(tags,'B','Clarity'),0);
 assert.equal(sandboxDevelopmentLessons(tags,'A','Structured Execution'),0);
 assert.deepEqual(advanceSandboxDevelopment({tags:[],topic:'A',phase:'Clarity',conditionKept:true,lessonCompleted:true}),[]);
 assert.throws(()=>hasSandboxDevelopmentPlan(['sandbox-development-plan:v999']),/Unsupported/);
});

test('legacy Preview trajectories can enter the adaptive curriculum without rewriting evidence',()=>{
 const migrated=migrateSandboxDevelopmentTags({tags:['existing-integrity-tag'],topic:'Functions and graphs',phase:'Clarity',completedLessons:8});
 assert.equal(hasSandboxDevelopmentPlan(migrated),true);
 assert.ok(migrated.includes('sandbox-recovery-continuation:v1'));
 assert.equal(sandboxDevelopmentLessons(migrated,'Functions and graphs','Clarity'),8);
 assert.ok(migrated.includes('existing-integrity-tag'));
 assert.deepEqual(migrateSandboxDevelopmentTags({tags:migrated,topic:'Functions and graphs',phase:'Clarity',completedLessons:99}),migrated);
});

test('existing development-plan trajectories receive the additive recovery schedule without changing lesson history',()=>{
 const tags=[marker,'existing-integrity-tag','sandbox-development-lessons:fractions:Time Pressure Stability:12'];
 const migrated=migrateSandboxRecoveryContinuationTags(tags);
 assert.ok(migrated.includes(SANDBOX_RECOVERY_CONTINUATION_V1));
 assert.equal(sandboxDevelopmentLessons(migrated,'fractions','Time Pressure Stability'),12);
 assert.ok(migrated.includes('existing-integrity-tag'));
 assert.deepEqual(migrateSandboxRecoveryContinuationTags(migrated),migrated);
 assert.deepEqual(migrateSandboxRecoveryContinuationTags(['legacy-tag']),['legacy-tag']);
});

test('eligible existing-plan recovery migration is additive in every runtime',()=>{
 const existingPlan=[marker,'existing-integrity-tag'];
 assert.equal(shouldMigrateSandboxDevelopmentTags(existingPlan),true);
 assert.equal(shouldMigrateSandboxDevelopmentTags([...existingPlan,SANDBOX_RECOVERY_CONTINUATION_V1]),true);
 assert.equal(shouldMigrateSandboxDevelopmentTags([...existingPlan,SANDBOX_RECOVERY_CONTINUATION_V1,SANDBOX_VISIBLE_TRAINING_TIMING_V1]),false);
 assert.equal(shouldMigrateSandboxDevelopmentTags(['legacy-tag']),true);
});

test('planned conduct does not award accurate observations or conceal an error',()=>{
 const run=runLesson({seed:seedFor('quietly_strong'),phase:'Clarity',state:{stability:'Low',progressionAuthority:'building'},tags:[marker],previous:null,session:1,sequence:0});
 const turn=structuredClone(run.turns[0]);const key=Object.keys(turn.specialistObservations)[0];
 turn.specialistObservations[key].optionId='wrong-option';
 assert.equal(compareSandboxTurn(turn).observationExact,false);
});

test('missing compatible scenes fail explicitly rather than fabricate stronger evidence',()=>{
 const phase='Clarity',set=getDrillSchemaDefinition('training',phase).sets.find(s=>!s.modelingOnly)!;
 assert.throws(()=>selectSandboxOutcome({seed:seedFor('quietly_strong'),outcomes:outcomesFor(phase,set.setId,1).filter(o=>o.trajectoryClass!=='supported'),context:{
  canonicalPhase:phase,canonicalStability:'Low',prescribedPhase:phase,setId:set.setId,repNumber:1,sequenceNumber:1,behaviorModelVersion:2,
  continuityTags:[marker],developmentTopicKey:'test topic',developmentRepIndex:0,
 }}),/no compatible supported/);
});

test('Diagnosis shares profile strengths and weakness without overriding its placement evaluator',()=>{
 const seed=seedFor('pressure_fragile');
 for(const probeId of ['clarity.recognition','execution.repeatability','time.consistency'] as DiagnosisProbeId[]) {
  const probe=DIAGNOSIS_PROBES[probeId];
  const outcomes:SandboxDiagnosisOutcomeDefinition[]=classes.map((cls,i)=>({
   key:`generic-${probeId}-${i}`,version:1,probeId,studentBehavior:'Generic public-contract diagnosis.',trajectoryClass:cls,weight:1,simulatedElapsedSeconds:48,
   canonicalObservations:probe.dimensions.map(d=>({dimensionId:d,behaviorId:DIAGNOSIS_OBSERVATION_MATRIX[d].options.find(o=>o.behaviorClass===cls)!.id})),
  }));
  const selected=selectSandboxDiagnosisOutcome({seed,profileSeed:seed,outcomes,context:{startingPhase:'Clarity',probeId,sequenceNumber:1,behaviorModelVersion:2,continuityTags:[marker],developmentTopicKey:'test topic'}});
  assert.equal(selected.trajectoryClass,probe.primaryPhase==='Time Pressure Stability'?'conditional':'supported');
 }
});


test('Controlled Discomfort scenarios preserve established method structure while varying pressure response',()=>{
 const seed=seedFor('reassurance_seeker');
 const probe=DIAGNOSIS_PROBES['stack.challenge_no_timer'];
 const outcomes:SandboxDiagnosisOutcomeDefinition[]=classes.map((cls,index)=>({
  key:`coherent-${index}`,version:1,probeId:'stack.challenge_no_timer',studentBehavior:'One continuous student response.',trajectoryClass:cls,weight:1,simulatedElapsedSeconds:48,
  canonicalObservations:(cls==='conditional'
   ? [['clarity.method','correct_method_cleanly'],['execution.start','valid_independent_start'],['execution.step_discipline','structure_maintained'],['difficulty.initial_response','avoidant_hesitation'],['difficulty.tolerance','brief_hold_then_break'],['difficulty.rescue_dependence','early_repeated_rescue']]
   : [['clarity.method','correct_method_cleanly'],['execution.start','valid_independent_start'],['execution.step_discipline','structure_maintained'],['difficulty.initial_response','controlled_attempt'],['difficulty.first_step_control','controlled_independent_step'],['difficulty.tolerance','holds_and_recovers'],['difficulty.rescue_dependence','no_rescue']])
   .map(([dimensionId,behaviorId])=>({dimensionId,behaviorId})),
 }));
 const selected=selectSandboxDiagnosisOutcome({seed,profileSeed:seed,outcomes,context:{startingPhase:'Clarity',probeId:probe.id,sequenceNumber:1,behaviorModelVersion:2,continuityTags:[marker],developmentTopicKey:'test topic'}});
 assert.ok(selected.canonicalObservations.some(o=>o.dimensionId==='execution.step_discipline'&&o.behaviorId==='structure_maintained'));
 assert.ok(selected.canonicalObservations.some(o=>o.dimensionId==='difficulty.tolerance'));
 assert.ok(selected.canonicalObservations.length<probe.dimensions.length);
});

test('native Diagnosis establishes the missing profile phases through observed probes',()=>{
 for(const profile of ['reassurance_seeker','pressure_fragile']) {
  const seed=seedFor(profile),history:any[]=[];
  let decision=evaluateEvidenceCompleteDiagnosis(rebuildSandboxDiagnosisState({startingPhase:'Clarity',history}));
  for(let i=0;i<20 && !decision.complete;i++) {
   assert.ok(decision.nextProbeId,JSON.stringify(decision));
   const probeId=decision.nextProbeId!,probe=DIAGNOSIS_PROBES[probeId];
   const outcomes:SandboxDiagnosisOutcomeDefinition[]=classes.map((cls,index)=>({
    key:`public-contract-${probeId}-${index}`,version:1,probeId,studentBehavior:'Generic public-contract diagnosis.',trajectoryClass:cls,weight:1,simulatedElapsedSeconds:48,
    canonicalObservations:probeId==='stack.challenge_no_timer'
     ? ({
        supported:[
         ['clarity.method','correct_method_cleanly'],['execution.start','valid_independent_start'],['execution.step_discipline','structure_maintained'],
         ['difficulty.initial_response','controlled_attempt'],['difficulty.first_step_control','controlled_independent_step'],['difficulty.tolerance','holds_and_recovers'],['difficulty.rescue_dependence','no_rescue'],
        ],
        near_stable:[
         ['clarity.method','correct_method_cleanly'],['execution.start','valid_independent_start'],['execution.step_discipline','structure_maintained'],
         ['difficulty.initial_response','brief_hesitation_then_attempt'],['difficulty.first_step_control','plausible_step_with_uncertainty'],['difficulty.tolerance','holds_with_visible_instability'],['difficulty.rescue_dependence','meaningful_attempt_then_checks'],
        ],
        conditional:[
         ['clarity.method','correct_method_cleanly'],['clarity.reason','clear_reason'],['execution.start','valid_independent_start'],['execution.step_discipline','structure_maintained'],
         ['difficulty.initial_response','avoidant_hesitation'],['difficulty.tolerance','brief_hold_then_break'],['difficulty.rescue_dependence','early_repeated_rescue'],
        ],
        breakdown:[
         ['clarity.method','correct_method_cleanly'],['execution.start','valid_independent_start'],['execution.step_discipline','material_step_drift'],
         ['difficulty.first_step_control','unstable_or_guessing_step'],['difficulty.tolerance','exits_difficulty'],['difficulty.rescue_dependence','immediate_rescue'],
        ],
       }[cls] as Array<[string,string]>).map(([dimensionId,behaviorId])=>({dimensionId,behaviorId}))
     : probe.dimensions.map(d=>{
        const observedClass=DIAGNOSIS_OBSERVATION_MATRIX[d].phase===probe.primaryPhase?cls:'supported';
        return {dimensionId:d,behaviorId:DIAGNOSIS_OBSERVATION_MATRIX[d].options.find(o=>o.behaviorClass===observedClass)!.id};
       }),
   }));
   let outcome=selectSandboxDiagnosisOutcome({seed,profileSeed:seed,outcomes,context:{startingPhase:'Clarity',probeId,sequenceNumber:i+1,behaviorModelVersion:2,continuityTags:[marker],developmentTopicKey:'test topic'}});
   // Match the native independent-only protocol: it cannot establish an
   // unelicited explanation, even when the student solves independently.
   if(probeId==='stack.normal_independent')outcome={...outcome,canonicalObservations:outcome.canonicalObservations.map(o=>['clarity.vocabulary','clarity.reason'].includes(o.dimensionId)?{...o,behaviorId:'not_observed'}:o)};
   history.push(buildSandboxDiagnosisProbeResult({outcome,observations:outcome.canonicalObservations,supportEvent:'none',sequenceNumber:i+1,timingBaselineSeconds:decision.timingBaseline.baselineSeconds}));
   decision=evaluateEvidenceCompleteDiagnosis(rebuildSandboxDiagnosisState({startingPhase:'Clarity',history}));
  }
  assert.equal(decision.complete,true,profile);
  assert.equal(decision.placementPhase,profile==='pressure_fragile'?'Time Pressure Stability':'Structured Execution',JSON.stringify(decision));
 }
});

test('coverage targeting preserves consolidation and intermediate recovery',()=>{
 const phase='Structured Execution',set=getDrillSchemaDefinition('training',phase).sets.find(s=>!s.modelingOnly)!;
 const candidates=outcomesFor(phase,set.setId,1);
 for(const profile of SANDBOX_BEHAVIOR_PROFILE_IDS_V1) {
  const seed=seedFor(profile);
  const tags=migrateSandboxDevelopmentTags({tags:[],topic:'test topic',phase,completedLessons:2});
  for(const previous of ['supported','breakdown'] as const) {
   const context={canonicalPhase:phase,canonicalStability:'High' as const,prescribedPhase:phase,
    setId:set.setId,repNumber:1,sequenceNumber:1,behaviorModelVersion:2 as const,continuityTags:tags,
    previousTrajectoryClass:previous,developmentTopicKey:'test topic',developmentRepIndex:0,
    developmentCoverageTarget:'prerequisite' as const,developmentBankKey:'sandbox_stateful_environment',developmentBankVersion:4};
   const selected=selectSandboxOutcome({seed,outcomes:candidates,context});
   assert.equal(selected.trajectoryClass,previous==='breakdown'?'near_stable':'supported');
   assert.equal(selected.key,selectSandboxOutcome({seed,outcomes:candidates,context:{...context,developmentCoverageTarget:undefined}}).key);
  }
 }
});

test('coverage targeting can prefer a distinct authored check within a scheduled challenge class',()=>{
 const phase='Structured Execution',set=getDrillSchemaDefinition('training',phase).sets.find(s=>!s.modelingOnly)!;
 const candidates=outcomesFor(phase,set.setId,1);
 const breakdown=candidates.find(o=>o.trajectoryClass==='breakdown')!;
 const seed=seedFor('fast_recovery');
 const context={canonicalPhase:phase,canonicalStability:'Medium' as const,prescribedPhase:phase,
  setId:set.setId,repNumber:1,sequenceNumber:1,behaviorModelVersion:2 as const,continuityTags:[marker],
  developmentTopicKey:'test topic',developmentRepIndex:0,developmentCoverageTarget:'prerequisite' as const,
  developmentBankKey:'sandbox_stateful_environment',developmentBankVersion:4};
 assert.equal(selectSandboxOutcome({seed,outcomes:candidates,context}).key,breakdown.key);
});


test('new V4 allocation reserves missing authentic challenge capacity without changing existing learners',()=>{
 const initial = SANDBOX_BEHAVIOR_PROFILE_IDS_V1.filter(id=>id!=='fast_recovery').map(seedFor);
 const snapshot = [...initial];
 assert.equal(sandboxPrerequisiteRosterCapacity({activeSeeds:initial,uninitializedStudents:0}),'additional_student_required');
 assert.equal(sandboxPrerequisiteRosterCapacity({activeSeeds:initial,uninitializedStudents:1}),'uninitialized_student');
 const preferred = sandboxPrerequisiteAllocationPreference({activeSeeds:initial,otherwisePreferred:['quietly_strong']});
 const added = selectSandboxBehaviorProfileSeed({baseSeed:'fresh-capacity',existingSeeds:initial,preferredProfiles:preferred});
 assert.equal(resolveSandboxBehaviorProfile(added),'fast_recovery');
 assert.deepEqual(initial,snapshot);
 assert.equal(sandboxPrerequisiteRosterCapacity({activeSeeds:[...initial,added],uninitializedStudents:0}),'established');
 assert.deepEqual(sandboxPrerequisiteAllocationPreference({activeSeeds:[...initial,added],otherwisePreferred:['quietly_strong']}),['quietly_strong']);
});

test('every new roster establishes challenge capacity on its first allocation and retains diversity',()=>{
 for(let trial=0;trial<32;trial++){
  const seeds:string[]=[];
  for(let i=0;i<6;i++){
   const seed=selectSandboxBehaviorProfileSeed({baseSeed:`roster-${trial}-${i}`,existingSeeds:seeds,preferredProfiles:sandboxPrerequisiteAllocationPreference({activeSeeds:seeds})});
   seeds.push(seed);
   assert.equal(sandboxPrerequisiteRosterCapacity({activeSeeds:seeds,uninitializedStudents:0}),'established');
  }
  assert.equal(new Set(seeds.map(resolveSandboxBehaviorProfile)).size,6);
 }
});

test('six unbooked native entry allocations reserve one authored recovery profile without advertising a live route',()=>{
 for(let account=0;account<32;account++){
  const reserved:string[]=[];
  for(let student=0;student<6;student++){
   const chosen=selectSandboxBehaviorProfileSeed({
     baseSeed:`unbooked-entry-${account}-${student}`,
     existingSeeds:reserved,
     // Native intro entry can run for every student before any training is booked.
     preferredProfiles:sandboxPrerequisiteAllocationPreference({activeSeeds:[],reservedSeeds:reserved}),
   });
   reserved.push(chosen);
  }
  assert.equal(reserved.map(resolveSandboxBehaviorProfile).filter(x=>x==='fast_recovery').length,1);
  assert.equal(new Set(reserved.map(resolveSandboxBehaviorProfile)).size,6);
  // Reserved profile does not change current booked-route availability.
  assert.equal(sandboxPrerequisiteRosterCapacity({activeSeeds:[],uninitializedStudents:0}),'additional_student_required');
 }
});

test("new compact three-student rosters reserve complementary authored profiles without reseeding", async () => {
 const { sandboxCompactRosterAllocationPreference } = await import('./sandboxDevelopmentPlan');
 for(let trial=0;trial<24;trial++){
  const seeds:string[]=[];
  for(let i=0;i<3;i++) {
   const seed=selectSandboxBehaviorProfileSeed({baseSeed:`compact-${trial}-${i}`,existingSeeds:seeds,
    preferredProfiles:sandboxCompactRosterAllocationPreference({existingSeeds:seeds})});
   seeds.push(seed);
  }
  assert.deepEqual(seeds.map(resolveSandboxBehaviorProfile),["fast_recovery","reassurance_seeker","clarity_fragile"]);
  assert.deepEqual(sandboxCompactRosterAllocationPreference({existingSeeds:seeds,otherwisePreferred:["pressure_fragile"]}),["pressure_fragile"]);
 }
});
