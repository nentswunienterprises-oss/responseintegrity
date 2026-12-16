import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureQualificationEvents, testAccountControllerEnabled, fixturePracticalProofs } from './testAccountFixtures';
import { SPECIALIST_TEST_STATES } from '../shared/testAccountPresets';
import { evaluateSandboxQualification } from '../shared/sandboxQualificationPolicy';
const ref='jftlxeacphvbnhbsbpxc';
const env={VERCEL_ENV:'preview',SUPABASE_URL:`https://${ref}.supabase.co`,DATABASE_URL:`postgres://postgres.${ref}:unused@pooler.supabase.com/db`};
test('controller requires matching isolated API and database targets',()=>{
 assert.equal(testAccountControllerEnabled(env),true);
 assert.equal(testAccountControllerEnabled({...env,VERCEL_ENV:'production',NODE_ENV:'development'}),false);
 assert.equal(testAccountControllerEnabled({...env,DATABASE_URL:'postgres://postgres.production:unused@pooler.supabase.com/db'}),false);
 assert.equal(testAccountControllerEnabled({...env,DATABASE_URL:undefined}),false);
});
for(const [index,preset] of SPECIALIST_TEST_STATES.entries()) test(`${preset.key} preserves its unfinished checkpoint`,()=>{
 const f={id:'fixture',user_id:'test',assignment_id:'assignment',role:'tutor' as const,state:preset.key,created_at:'2026-12-16T10:00:00Z',baseline:{bankVersion:1}};
 const events=fixtureQualificationEvents(f);
 const result=evaluateSandboxQualification(events,{activated:true});
 assert.equal(result.developmentCoverageReady,index>=2);
 assert.equal(result.qualificationReady,index>=4);
 assert.equal(result.qualifyingSessions,index>=4?8:0);
 assert.ok(events.every(e=>e.sourceType==='synthetic_test_setup_v1'));
 assert.equal(fixturePracticalProofs(f).length,0,'unpinned practical versions must fail closed');
 if(index>=4){
  const bad={...events[events.length-1],id:'real-error',occurredAt:'2026-12-16T11:00:00Z',materialError:true};
  assert.equal(evaluateSandboxQualification([...events,bad],{activated:true}).qualificationReady,false);
 }
});
