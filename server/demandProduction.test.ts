import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemandDatabase } from './testing/demandDatabase';
import { demandAssignmentBlock, handoverSla, PARENT_EXPERIENCE_QUESTIONS, SUPPORT_PREFERENCE_QUESTIONS, RI_EXPLANATION_SCRIPT, RI_EXPLANATION_QUESTIONS, RI_EXPLANATION_VERSION, RI_UNDERSTANDING_CRITERIA, RI_UNDERSTANDING_REVIEW_VERSION, isRiExplanationEvidenceComplete } from '../shared/demandProduction';
import { buildProductionEconomy } from './productionEconomy';

test('Demand migration, compatibility and database integrity boundaries', async (t) => {
  const { db, migration, assessmentMigration, completionMigration, part3RubricMigration, nullGuardMigration } = await createDemandDatabase();
  t.after(() => db.close());
  const row = async (user: string) => (await db.query('SELECT * FROM parent_enrollments WHERE user_id=$1',[user])).rows[0];
  const command = (id: string, action: string, status: string | null = null, owner: string | null = null, entry: string | null = null, note: string | null = null, actor = 'coo') =>
    db.query('SELECT update_demand_production($1,$2,$3,$4,$5,$6,$7)', [id,actor,action,status,owner,entry,note]);
  const completeAssessment = (id: string) => db.query('SELECT save_parent_qualification_assessment($1,$2,$3::jsonb)', [id,'coo',JSON.stringify({
    parentExperience:{parentAccount:'Parent describes recurring difficulty with fractions.'},
    supportPreferences:{evidence:'Parent prefers structured weekly support.'},
    riExplanation:{
      interviewerObservation:'Parent can explain the distinction between understanding and execution.',
      scriptPresented:true,
      explanationVersion:RI_EXPLANATION_VERSION,
      understandingReviewVersion:RI_UNDERSTANDING_REVIEW_VERSION,
      responses:{ri_session_expectation:'Learner practises specific mathematical responses through planned repetitions.'},
      understandingReview:Object.fromEntries(RI_UNDERSTANDING_CRITERIA.map(({id})=>[id,{disposition:'parent_articulated'}])),
    },
    commercialReadiness:{evidence:'Parent has reviewed the available monthly arrangements.'},
  })]);
  await t.test('migration is repeatable; legacy evidence stays unknown and live Pilot remains usable', async () => {
    await db.exec(migration);
    await db.exec(assessmentMigration);
    await db.exec(completionMigration);
    await db.exec(part3RubricMigration);
    await db.exec(nullGuardMigration);
    const legacy = await row('legacy');
    assert.equal(legacy.demand_flow_version,0); assert.equal(legacy.qualification_status,null);
    assert.equal(legacy.qualification_completed_at,null); assert.equal(legacy.handover_completed_at,null);
    assert.equal(demandAssignmentBlock(legacy),null);
    assert.equal((await db.query("SELECT onboarding_type FROM parents WHERE user_id='legacy'")).rows[0].onboarding_type,'pilot');
    await db.exec("UPDATE parent_enrollments SET status='session_booked' WHERE user_id='legacy'");
    await assert.rejects(command(legacy.id,'qualification','qualified','coo',null,'Invented history'),/Historical/);
  });
  await db.exec("INSERT INTO users(id,role) VALUES ('new','parent'),('rejected','parent'); INSERT INTO parents(user_id) VALUES ('new'),('rejected'); INSERT INTO parent_enrollments(user_id) VALUES ('new'),('rejected');");
  const fresh = await row('new');
  await t.test('new application starts pending, undecided and cannot skip the qualified gate', async () => {
    assert.equal(fresh.qualification_status,'pending'); assert.equal(fresh.demand_flow_version,1);
    assert.equal((await db.query("SELECT onboarding_type FROM parents WHERE user_id='new'")).rows[0].onboarding_type,'pending');
    for (const entry of ['pilot','commercial']) await assert.rejects(command(fresh.id,'entry',null,null,entry),/Qualify/);
    await assert.rejects(db.exec("UPDATE parent_enrollments SET assigned_tutor_id='specialist' WHERE user_id='new'"),/required before assignment/);
    await assert.rejects(db.exec("UPDATE parent_enrollments SET demand_flow_version=0 WHERE user_id='new'"),/cannot be changed/);
    await assert.rejects(db.exec("UPDATE parent_enrollments SET is_sandbox_account=true WHERE user_id='new'"),/Sandbox exemption/);
  });
  await t.test('qualification state, owner, contact and decision evidence persist with actor validation', async () => {
    await command(fresh.id,'qualification','contact_required','coo',null,'Call requested');
    await command(fresh.id,'qualification','contacted','coo',null,'Phone assessment');
    const contacted = await row('new'); assert.ok(contacted.qualification_contacted_at);
    await command(fresh.id,'qualification','follow_up','coo',null,'Confirm availability');
    assert.equal((await row('new')).qualification_contacted_at.getTime(),contacted.qualification_contacted_at.getTime());
    await assert.rejects(command(fresh.id,'qualification','qualified','coo',null,null),/requires owner/);
    await assert.rejects(command(fresh.id,'qualification','qualified','coo',null,'Premature decision'),/four-part|section/);
    await db.query('SELECT save_parent_qualification_assessment($1,$2,$3::jsonb)', [fresh.id,'coo',JSON.stringify({
      parentExperience:{parentAccount:'Parent describes the learner’s mathematics experience.'},
    })]);
    await assert.rejects(command(fresh.id,'qualification','qualified','coo',null,'Partial evidence is not enough'),/supportPreferences/);
    await completeAssessment(fresh.id);
    const assessed = await row('new');
    assert.equal(Object.keys(assessed.qualification_assessment).length,4);
    assert.ok(assessed.qualification_assessment_updated_at);
    await assert.rejects(command(fresh.id,'qualification','qualified','coo',null,'Fit confirmed','new'),/authorized staff/);
    await command(fresh.id,'qualification','qualified','coo',null,'Fit and availability confirmed');
    const qualified = await row('new'); assert.equal(qualified.qualification_decided_by,'coo'); assert.ok(qualified.qualification_completed_at);
    await assert.rejects(db.query('SELECT save_parent_qualification_assessment($1,$2,$3::jsonb)', [fresh.id,'coo',JSON.stringify({
      parentExperience:{parentAccount:'Changed after decision'},
      supportPreferences:{evidence:'Existing'},
      riExplanation:{evidence:'Existing'},
      commercialReadiness:{evidence:'Existing'},
    })]),/locked after the decision/);
    await assert.rejects(command(fresh.id,'qualification','pending'),/already completed/);
  });
  await t.test('entry and handover require distinct recipient and next-action evidence; assignment then opens', async () => {
    await assert.rejects(command(fresh.id,'handover',null,'recipient',null,'Assign'),/entry must be selected/);
    await command(fresh.id,'entry',null,null,'commercial');
    await assert.rejects(command(fresh.id,'handover',null,'coo',null,'Assign'),/distinct receiving/);
    await assert.rejects(command(fresh.id,'handover',null,'new',null,'Assign'),/existing staff/);
    await assert.rejects(command(fresh.id,'handover',null,'recipient'),/next action/);
    await command(fresh.id,'handover',null,'recipient',null,'Recipient accepted; assign next available specialist');
    const handed = await row('new'); assert.equal(handed.handover_to_user_id,'recipient'); assert.equal(handed.handover_from_user_id,'coo');
    assert.ok(handed.handover_completed_at); assert.equal(handed.current_step,'awaiting-assignment'); assert.equal(demandAssignmentBlock(handed),null);
    assert.equal(handoverSla(handed).status,'within_standard');
    await db.exec("UPDATE parent_enrollments SET assigned_tutor_id='specialist',status='awaiting_tutor_acceptance' WHERE user_id='new'");
    await assert.rejects(db.exec("UPDATE parents SET onboarding_type='pilot' WHERE user_id='new'"),/already been decided/);
  });
  await t.test('not qualified is terminal and cannot be assigned or handed over', async () => {
    const rejected = await row('rejected');
    await completeAssessment(rejected.id);
    await command(rejected.id,'qualification','not_qualified','coo',null,'Outside supported intake');
    await assert.rejects(command(rejected.id,'entry',null,null,'pilot'),/Qualify/);
    await assert.rejects(command(rejected.id,'handover',null,'recipient',null,'Assign'),/entry must be selected/);
    await assert.rejects(db.exec("UPDATE parent_enrollments SET status='confirmed' WHERE user_id='rejected'"),/required before assignment/);
  });
  await t.test('24-hour SLA uses persisted qualification and transfer timestamps, including pending breaches', () => {
    const e = { qualification_status:'qualified',qualification_completed_at:'2026-09-01T10:00:00Z' };
    assert.equal(handoverSla(e,new Date('2026-09-02T10:00:00Z')).status,'pending');
    assert.equal(handoverSla(e,new Date('2026-09-02T10:00:01Z')).status,'breached');
    assert.equal(handoverSla({...e,handover_completed_at:'2026-09-02T11:00:00Z'}).hours,25);
    assert.equal(handoverSla({}).status,'not_measurable');
  });
  await t.test('first code, original source and campaign cannot be overwritten', async () => {
    await db.exec("UPDATE users SET production_link_code='DEMAND01',tracking_source='community',tracking_campaign='September' WHERE id='new'");
    for (const update of ["production_link_code='DEMAND02'","production_link_code=NULL","tracking_source='stolen'","tracking_campaign='October'"]) {
      await assert.rejects(db.exec(`UPDATE users SET ${update} WHERE id='new'`),/cannot be reassigned/);
    }
  });
  await t.test('client roles cannot invoke the internal decision RPC or write station evidence', async () => {
    await db.exec('GRANT SELECT,UPDATE ON parent_enrollments TO authenticated; SET ROLE authenticated;');
    try {
      await assert.rejects(command(fresh.id,'entry',null,null,'pilot'),/permission denied/);
      await assert.rejects(db.exec("UPDATE parent_enrollments SET qualification_note='spoof' WHERE user_id='new'"),/require the server/);
    } finally { await db.exec('RESET ROLE'); }
  });
});

test('Part 3 database qualification guard rejects missing, null and malformed mandatory evidence', async (t) => {
  const { db } = await createDemandDatabase();
  t.after(() => db.close());
  let ordinal = 0;
  const createEnrollment = async () => {
    const user = `nullguard-${++ordinal}`;
    await db.query("INSERT INTO users(id,role) VALUES ($1,'parent')", [user]);
    await db.query('INSERT INTO parents(user_id) VALUES ($1)', [user]);
    return (await db.query('INSERT INTO parent_enrollments(user_id) VALUES ($1) RETURNING id', [user])).rows[0].id;
  };
  const enrollment = (id: string) => db.query('SELECT * FROM parent_enrollments WHERE id=$1', [id]).then(result => result.rows[0]);
  const valid = () => ({
    parentExperience: { parentAccount: 'Recorded parent experience' },
    supportPreferences: { evidence: 'Recorded support preferences' },
    riExplanation: {
      parentAccount: 'Explanation presented and understanding recorded',
      scriptPresented: true,
      explanationVersion: RI_EXPLANATION_VERSION,
      understandingReviewVersion: RI_UNDERSTANDING_REVIEW_VERSION,
      responses: { ri_session_expectation: 'Independent mathematical practice.' },
      understandingReview: Object.fromEntries(RI_UNDERSTANDING_CRITERIA.map(({id}) => [id, { disposition: 'parent_articulated' }])),
    },
    commercialReadiness: { evidence: 'Recorded commercial readiness' },
  });
  const save = (id: string, assessment: unknown, actor = 'coo') => db.query('SELECT save_parent_qualification_assessment($1,$2,$3::jsonb)', [id,actor,JSON.stringify(assessment)]);
  const decide = (id: string, status: string) => db.query('SELECT update_demand_production($1,$2,$3,$4,$5,$6,$7)', [id,'coo','qualification',status,'coo',null,'Decision based on recorded evidence']);
  const cases: [string, (assessment: any) => void][] = [
    ['missing script flag', a => delete a.riExplanation.scriptPresented],
    ['null script flag', a => a.riExplanation.scriptPresented = null],
    ['string instead of boolean flag', a => a.riExplanation.scriptPresented = 'true'],
    ['missing explanation version', a => delete a.riExplanation.explanationVersion],
    ['null explanation version', a => a.riExplanation.explanationVersion = null],
    ['missing rubric version', a => delete a.riExplanation.understandingReviewVersion],
    ['null rubric version', a => a.riExplanation.understandingReviewVersion = null],
    ['missing answer', a => delete a.riExplanation.responses.ri_session_expectation],
    ['non-string answer', a => a.riExplanation.responses.ri_session_expectation = 42],
    ['whitespace-only answer', a => a.riExplanation.responses.ri_session_expectation = '\t\n'],
    ['missing rubric object', a => delete a.riExplanation.understandingReview],
    ['null rubric object', a => a.riExplanation.understandingReview = null],
    ['missing criterion', a => delete a.riExplanation.understandingReview.planned_repetitions],
    ['null criterion', a => a.riExplanation.understandingReview.planned_repetitions = null],
    ['empty criterion object', a => a.riExplanation.understandingReview.planned_repetitions = {}],
    ['missing disposition', a => a.riExplanation.understandingReview.planned_repetitions = {note: 'Note only'}],
    ['null disposition', a => a.riExplanation.understandingReview.planned_repetitions = {disposition: null}],
    ['unknown disposition', a => a.riExplanation.understandingReview.planned_repetitions = {disposition: 'unknown'}],
    ['missing clarification note', a => a.riExplanation.understandingReview.planned_repetitions = {disposition: 'specialist_clarified'}],
    ['null clarification note', a => a.riExplanation.understandingReview.planned_repetitions = {disposition: 'still_unclear', note: null}],
    ['non-string clarification note', a => a.riExplanation.understandingReview.planned_repetitions = {disposition: 'specialist_clarified', note: 42}],
    ['whitespace-only clarification note', a => a.riExplanation.understandingReview.planned_repetitions = {disposition: 'still_unclear', note: '\t\n'}],
  ];
  for (const [name, mutate] of cases) await t.test(name, async () => {
    const id = await createEnrollment();
    const invalid = valid(); mutate(invalid);
    await save(id, invalid); // Draft evidence is allowed; only completion fails closed.
    for (const status of ['qualified','not_qualified']) await assert.rejects(decide(id, status), /Part 3/);
    const persisted = await enrollment(id);
    assert.equal(persisted.qualification_completed_at, null);
    assert.equal(persisted.qualification_decided_by, null);
    assert.equal(persisted.qualification_status, 'pending');
  });
  await t.test('valid mixed dispositions preserve evidence, staff authority and terminal lock', async () => {
    const id = await createEnrollment();
    const assessment: any = valid();
    assessment.riExplanation.understandingReview.planned_repetitions = { disposition: 'specialist_clarified', note: 'Clarified planned reps.' };
    assessment.riExplanation.understandingReview.weekly_conditioning = { disposition: 'still_unclear', note: 'Parent still uncertain.' };
    await assert.rejects(save(id, assessment, `nullguard-${ordinal}`), /authorized staff/);
    await db.exec('SET ROLE authenticated');
    try { await assert.rejects(save(id, assessment), /permission denied/); }
    finally { await db.exec('RESET ROLE'); }
    await save(id, assessment);
    assert.deepEqual((await enrollment(id)).qualification_assessment, assessment);
    await decide(id, 'qualified');
    assert.equal((await enrollment(id)).qualification_status, 'qualified');
    await assert.rejects(save(id, valid()), /locked after the decision/);
  });
});

test('metrics require payment plus accepted/unlocked service and keep free Pilot separate', () => {
  const base:any = { links:[], applications:[],users:[],assignments:[],trialCases:[],trialPlacements:[],closes:[],
    leads:[{id:'l',user_id:'p',production_link_code:'DEMAND01'}],
    enrollments:[{id:'e',user_id:'p',proposal_id:'q',demand_flow_version:0,status:'confirmed'}],
    parents:[{user_id:'p',onboarding_type:'pilot'}],
    proposals:[{id:'q',enrollment_id:'e',accepted_at:'2026-09-01',student_id:'s',tutor_id:'t'}], payments:[] };
  const metrics=(data:any) => buildProductionEconomy(data).summary.demand;
  assert.equal(metrics(base).pilotEntry,1); assert.equal(metrics(base).verifiedConversions,0);
  const commercial={...base,parents:[{user_id:'p',onboarding_type:'commercial'}]};
  assert.equal(metrics(commercial).commercialEntry,0);
  const paid={...commercial,payments:[{enrollment_id:'e',parent_id:'p',proposal_id:'q',provider:'payfast',payment_status:'paid',paid_at:'2026-09-01',amount:1600}]};
  assert.equal(metrics(paid).verifiedConversions,1);
  assert.equal(metrics({...paid,proposals:[]}).verifiedConversions,0);
  assert.equal(metrics({...paid,enrollments:[{...base.enrollments[0],status:'proposal_sent'}]}).verifiedConversions,0);
  assert.equal(metrics({...paid,payments:undefined}).verifiedConversions,null);
  assert.equal(metrics({...paid,leads:[...base.leads,{...base.leads[0],id:'duplicate'}]}).captured,1);
});


test('Specialist assignment surfaces require current enrollment authority', () => {
  const routesSource = readFileSync(resolve(process.cwd(), 'server/routes.ts'), 'utf8');
  const cardSource = readFileSync(
    resolve(process.cwd(), 'client/src/components/tutor/StudentCard.tsx'),
    'utf8',
  );

  const podStart = routesSource.indexOf('"/api/tutor/pod"');
  const podEnd = routesSource.indexOf('"/api/tutor/pod-team"', podStart);
  const podSource = routesSource.slice(podStart, podEnd);
  assert.match(
    podSource,
    /operationalMode === "training"[\s\S]*students: \[\]/,
  );
  assert.match(
    podSource,
    /certificationMode === "training"[\s\S]*students: \[\]/,
  );
  assert.doesNotMatch(
    podSource,
    /canonicalStudents\.length === 0 && students\.length > 0/,
  );

  const studentListStart = routesSource.indexOf('"/api/tutor/students"');
  const studentListEnd = routesSource.indexOf('// Get tutor\'s sessions', studentListStart);
  const studentListSource = routesSource.slice(studentListStart, studentListEnd);
  assert.match(
    studentListSource,
    /certificationMode === "training"[\s\S]*return res\.json\(\[\]\)/,
  );
  assert.match(studentListSource, /authoritativeStudents/);

  const decisionStart = routesSource.indexOf(
    '"/api/tutor/students/:studentId/workflow/assignment-decision"',
  );
  const decisionEnd = routesSource.indexOf(
    '"/api/tutor/students/:studentId/workflow/intro-completed"',
    decisionStart,
  );
  const decisionSource = routesSource.slice(decisionStart, decisionEnd);
  assert.match(
    decisionSource,
    /certificationMode === "training"[\s\S]*Student assignments are not available while Specialist Training is active/,
  );
  assert.match(
    decisionSource,
    /\.eq\("assigned_tutor_id", dbUser\.id\)/,
  );
  assert.match(
    decisionSource,
    /\.eq\("status", "awaiting_tutor_acceptance"\)/,
  );
  assert.match(
    decisionSource,
    /certificationMode === "sandbox" && !enrollmentIsSandbox/,
  );
  assert.doesNotMatch(decisionSource, /endsWith\("@gmail\.com"\)/);

  const enrollmentUpdateIndex = decisionSource.indexOf(
    '.eq("status", "awaiting_tutor_acceptance")',
  );
  const studentMutationIndex = decisionSource.indexOf(
    'storage.updateStudent(studentId',
  );
  assert.ok(enrollmentUpdateIndex >= 0);
  assert.ok(studentMutationIndex > enrollmentUpdateIndex);

  assert.match(cardSource, /hasAuthoritativePendingAssignment/);
  assert.match(
    cardSource,
    /parentEnrollmentTutorId === cardTutorId/,
  );
});


test('approved Parent Qualification interview guide uses one understanding question and fixed criterion recording', () => {
  assert.equal(PARENT_EXPERIENCE_QUESTIONS.length, 8);
  assert.equal(SUPPORT_PREFERENCE_QUESTIONS.length, 11);
  assert.match(PARENT_EXPERIENCE_QUESTIONS[0], /^Tell me about your child/);
  assert.match(SUPPORT_PREFERENCE_QUESTIONS[10], /marks improved more slowly/);
  assert.match(RI_EXPLANATION_SCRIPT, /^Thank you for explaining your child's experience with mathematics/);
  assert.match(RI_EXPLANATION_SCRIPT, /planned sets of mathematical attempts/);
  assert.match(RI_EXPLANATION_SCRIPT, /Progression is not based simply on finishing an exercise/);
  assert.match(RI_EXPLANATION_SCRIPT, /athletic training/);
  assert.equal(RI_EXPLANATION_QUESTIONS.length, 1);
  assert.match(RI_EXPLANATION_QUESTIONS[0].question, /actually be doing during these sessions/);
  const recorded = {
    scriptPresented: true,
    explanationVersion: RI_EXPLANATION_VERSION,
    understandingReviewVersion: "conditioning-understanding-rubric-v1",
    responses: { ri_session_expectation: "Practising structured responses to mathematical questions." },
    understandingReview: Object.fromEntries([
      "observe_independent_work", "planned_repetitions", "evidence_led_training", "progressive_challenge", "weekly_conditioning",
    ].map((id) => [id, { disposition: "parent_articulated" }])),
  };
  assert.equal(isRiExplanationEvidenceComplete(recorded), true);
  assert.equal(isRiExplanationEvidenceComplete({ ...recorded, responses: { ri_session_expectation: "" } }), false);
  assert.equal(isRiExplanationEvidenceComplete({ ...recorded, understandingReviewVersion: "legacy" }), false);
  assert.equal(isRiExplanationEvidenceComplete({ scriptPresented: true, responses: { ri_parent_response: "Legacy single answer" } }), false);
});
