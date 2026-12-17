export const QUALIFICATION_STATUSES = ["pending", "contact_required", "contacted", "follow_up", "qualified", "not_qualified"] as const;
export type QualificationStatus = typeof QUALIFICATION_STATUSES[number];
export type EntryType = "pending" | "pilot" | "commercial";

export function demandAssignmentBlock(enrollment: any): string | null {
  if (!enrollment) return "Enrollment not found";
  if (enrollment.demand_flow_version === 0 || enrollment.is_sandbox_account === true) return null;
  if (enrollment.demand_flow_version !== 1) return "Demand Production evidence is unavailable";
  if (enrollment.qualification_status !== "qualified" || !enrollment.qualification_completed_at || !enrollment.qualification_decided_by) {
    return "Qualification must be completed before assignment";
  }
  if (!enrollment.entry_selected_at || !enrollment.entry_selected_by) return "Select Pilot or Commercial before assignment";
  if (!enrollment.handover_completed_at || !enrollment.handover_from_user_id || !enrollment.handover_to_user_id) {
    return "Complete the transfer of responsibility before assignment";
  }
  return null;
}

export function handoverSla(enrollment: any, now = new Date()) {
  if (enrollment?.qualification_status !== "qualified" || !enrollment.qualification_completed_at) return { status: "not_measurable", hours: null };
  const start = Date.parse(enrollment.qualification_completed_at);
  const end = enrollment.handover_completed_at ? Date.parse(enrollment.handover_completed_at) : now.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return { status: "not_measurable", hours: null };
  const hours = (end - start) / 3_600_000;
  return { status: hours > 24 ? "breached" : enrollment.handover_completed_at ? "within_standard" : "pending", hours };
}

export function resolveEntryType(parent: any): EntryType | null {
  const value = parent?.onboarding_type;
  return value === "pilot" || value === "commercial" || value === "pending" ? value : null;
}

/**
 * Resolve the entry used by service billing without bypassing Demand review for
 * real new-flow parents. Synthetic Sandbox accounts and confirmed legacy
 * enrollments retain the existing commercial/pilot service path.
 */
export function resolveParentBillingEntryType(parent: any, enrollment: any): EntryType | null {
  const parentEntry = resolveEntryType(parent);
  const isSandbox = enrollment?.is_sandbox_account === true;
  const flowVersion = enrollment?.demand_flow_version;
  const isLegacyWithoutParent = !parent && (flowVersion === 0 || flowVersion === "0");
  if (!isSandbox && !isLegacyWithoutParent) return parentEntry;
  return parentEntry === "pilot" || parentEntry === "commercial" ? parentEntry : "commercial";
}

export const PARENT_QUALIFICATION_SECTIONS = [
  "parentExperience",
  "supportPreferences",
  "riExplanation",
  "commercialReadiness",
] as const;
export type ParentQualificationSection = typeof PARENT_QUALIFICATION_SECTIONS[number];

export const PARENT_EXPERIENCE_QUESTIONS = [
  "Tell me about your child and how math has been going recently.",
  "What's the most recent time you saw them really struggle with maths? What actually happened?",
  "When they get stuck, what do they do? How do they respond or react?",
  "What about that concerns or frustrates you the most?",
  "What have you tried to address the problem? Tutor, extra classes, helping at home, school support, online resources, or anything else?",
  "What made you decide to try those things? What did you expect them to change? If you stopped, why?",
  "If you could see that this problem was genuinely improving, what would be different about your child?",
  "Why does that matter to you?",
] as const;

export const SUPPORT_PREFERENCE_QUESTIONS = [
  "If someone new was going to help your child with mathematics, what would you want them to understand about your child before they start working together?",
  "Do you know what happens when your child comes across a question that looks different from the examples they have practiced, even if it involves something they have learned before?",
  "How does your child usually react when they make a mistake, especially when somebody else notices it?",
  "Have you noticed any differences in how your child approaches mathematics when they are working alone, with one adult, or around other learners? What seems to change?",
  "What happens when someone sits with your child and watches closely while they are working? Does it help, make them uncomfortable, or depend on the situation?",
  "What differences, if any, have you noticed between how your child works during ordinary practice and how they work in a timed environment, test, or examination?",
  "What kind of practice routine do you believe your child could maintain consistently, even during busy school weeks or holidays? What might make that difficult?",
  "If someone was working with your child regularly, how would you want them to decide what to focus on in each session? For example, what they are busy with in class currently, or what your child hasn't mastered properly, even if it's not something the class is actively working on at the moment, or what they will be writing about in exams ahead of what the class has started with?",
  "What kind of learning environment do you think suits your child best for additional support? For example, working individually, one-on-one, or in a group, online, or in person. What makes those options suitable or unsuitable?",
  "If your child received additional support for a month, what would you need to see or hear to feel confident that it was genuinely helping?",
  "Imagine your child's marks improved, but they still needed considerable help to start and complete unfamiliar questions on their own. Would you consider that successful support? What if they become more independent, but their marks improved more slowly?",
] as const;

export const RI_EXPLANATION_VERSION = "conditioning-mechanism-v2" as const;

export const RI_EXPLANATION_QUESTIONS = [
  {
    id: "ri_session_expectation",
    question: "From what I've explained, what do you understand your child would actually be doing during these sessions?",
  },
] as const;

export const RI_UNDERSTANDING_REVIEW_VERSION = "conditioning-understanding-rubric-v1" as const;
export const RI_UNDERSTANDING_DISPOSITIONS = ["parent_articulated", "specialist_clarified", "still_unclear"] as const;
export type RiUnderstandingDisposition = typeof RI_UNDERSTANDING_DISPOSITIONS[number];

export const RI_UNDERSTANDING_CRITERIA = [
  { id: "observe_independent_work", label: "The Specialist observes what the learner understands and can do independently, including where the response breaks down." },
  { id: "planned_repetitions", label: "The learner actively completes planned sets of mathematical attempts (reps), rather than only receiving explanations." },
  { id: "evidence_led_training", label: "The Specialist observes and records performance, gives appropriate correction, and repeats targeted practice." },
  { id: "progressive_challenge", label: "Greater difficulty and time pressure are introduced as the learner demonstrates more reliable independent execution." },
  { id: "weekly_conditioning", label: "A structured weekly rhythm and repeated exposure build dependable responses; one successful session alone is not enough." },
] as const;

export interface RiUnderstandingAssessment {
  disposition: RiUnderstandingDisposition;
  note?: string;
}

export const RI_EXPLANATION_SCRIPT = "Thank you for explaining your child's experience with mathematics.\n\nEarlier, you mentioned [briefly refer to the difficulty the parent described]. I'd like to explain how Response Integrity approaches difficulties like these, so you can understand what your child would actually experience with us.\n\nResponse Integrity is an online, one-on-one mathematics response-conditioning programme.\n\nWhen a child struggles with mathematics, the solution is not always another explanation. Sometimes they lack mathematical understanding. Other times, they understand something while being helped but struggle to use it independently, especially when questions become unfamiliar, mistakes happen or time is limited.\n\nWe begin by observing the learner's actual work. We look at what they understand, what they can do without assistance and where their response breaks down.\n\nThen we train what the evidence identifies.\n\nFor example, imagine your child knows how to solve an equation but loses their steps when the question looks different.\n\nInstead of simply explaining the answer and moving on, we identify what went wrong and give them structured opportunities to practise the response they need.\n\nThey complete planned sets of mathematical attempts, which we call reps. We observe how they perform, record what happens, provide appropriate correction and repeat the training. As their execution becomes more reliable, we introduce greater difficulty and eventually time pressure.\n\nProgression is not based simply on finishing an exercise or feeling more confident. It depends on what the learner demonstrates independently.\n\nYou can compare this to athletic training. Understanding a skill is important, but consistent performance is developed through preparation, deliberate practice and repeated exposure to appropriate challenges.\n\nThat is why we have a structured weekly training rhythm. One successful session is not the same as developing a dependable response.\n\nThroughout the programme, we aim to show you what your child can now do independently, what still needs work and what we are training next.\n\nImproved school performance is an important outcome we are working towards. But the foundation of our approach is building the understanding and reliable execution needed to support that performance.";

export interface ParentQualificationEvidence {
  parentAccount?: string;
  evidence?: string;
  interviewerObservation?: string;
  followUp?: string;
  responses?: Record<string, string>;
  scriptPresented?: boolean;
  explanationVersion?: string;
  understandingReviewVersion?: string;
  understandingReview?: Record<string, RiUnderstandingAssessment>;
  pricePresentationDelivered?: boolean;
  meetingClosureDelivered?: boolean;
}
export type ParentQualificationAssessment = Partial<Record<ParentQualificationSection, ParentQualificationEvidence>>;

export function isRiExplanationEvidenceComplete(item: ParentQualificationEvidence | undefined): boolean {
  if (!item?.scriptPresented || item.explanationVersion !== RI_EXPLANATION_VERSION
    || item.understandingReviewVersion !== RI_UNDERSTANDING_REVIEW_VERSION
    || !RI_EXPLANATION_QUESTIONS.every(({ id }) => item.responses?.[id]?.trim())) return false;

  return RI_UNDERSTANDING_CRITERIA.every(({ id }) => {
    const review = item.understandingReview?.[id];
    if (!review || !RI_UNDERSTANDING_DISPOSITIONS.includes(review.disposition)) return false;
    return review.disposition === "parent_articulated" || Boolean(review.note?.trim());
  });
}



export const COMMERCIAL_PURCHASING_PRIORITIES = [
  "Improved marks",
  "Individual attention",
  "A dependable person",
  "Evidence of improvement",
  "Affordability",
  "Flexibility or convenience",
] as const;

export const RI_COMMERCIAL_PRESENTATION = `Alright. I'd like to now establish whether our normal subscription model would be realistic for your family.
Response Integrity operates through monthly packages, with the standard options ranging from R1,600 to R3,200, depending on how frequently your child attends.
For 8 sessions, with your child being trained and conditioned twice a week, it is R1,600.
For 12 sessions, with your child being trained and conditioned three times a week, it is R2,400.
For 16 sessions, with your child being trained and conditioned four times a week, it is R3,200.
I want to understand whether, if you found the programme valuable and suitable for your child, continuing at one of these prices would be a realistic decision for your family.
Would any of these options be manageable for you on an ongoing basis?`;

export const RI_MEETING_CLOSURE = "Thank you for speaking with me. My team and I will assess your information and get back to you regarding the next steps.";


export function isCommercialReadinessEvidenceComplete(item: ParentQualificationEvidence | undefined): boolean {
  const r = item?.responses || {};
  let selectedPriorities: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(r.commercial_priorities || "[]");
    if (Array.isArray(parsed)) selectedPriorities = parsed;
  } catch {
    selectedPriorities = [];
  }
  const expenditureComplete = r.existing_expenditure === "yes"
    ? Boolean(r.expenditure_type?.trim() && r.expenditure_monthly_amount?.trim() && r.expenditure_worthwhile?.trim())
    : r.existing_expenditure === "no" && Boolean(r.no_expenditure_reason?.trim());
  const budgetComplete = r.budget_considered === "yes"
    ? Boolean(r.comfortable_monthly_range?.trim())
    : r.budget_considered === "no" && Boolean(r.budget_information_needed?.trim());
  return expenditureComplete
    && selectedPriorities.length > 0
    && Boolean(r.decision_authority?.trim())
    && budgetComplete
    && Boolean(item?.pricePresentationDelivered && r.price_response?.trim())
    && Boolean(r.continuing_commitment?.trim())
    && Boolean(item?.meetingClosureDelivered);
}

export function isParentQualificationAssessmentComplete(assessment: ParentQualificationAssessment | null | undefined): boolean {
  if (!assessment) return false;
  const parentExperience = assessment.parentExperience?.responses || {};
  const supportPreferences = assessment.supportPreferences?.responses || {};
  return Array.from({ length: 8 }, (_, index) => Boolean(parentExperience[`experience_${index + 1}`]?.trim())).every(Boolean)
    && Array.from({ length: 11 }, (_, index) => Boolean(supportPreferences[`support_${index + 1}`]?.trim())).every(Boolean)
    && isRiExplanationEvidenceComplete(assessment.riExplanation)
    && isCommercialReadinessEvidenceComplete(assessment.commercialReadiness);
}
