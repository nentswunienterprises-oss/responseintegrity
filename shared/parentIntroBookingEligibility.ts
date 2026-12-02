export interface ParentIntroBookingEligibilityInput {
  hasAssignedTutor: boolean;
  enrollmentStatus: string | null | undefined;
  isHandoverFlow: boolean;
}

export function canParentBookIntroSession({
  hasAssignedTutor,
  enrollmentStatus,
  isHandoverFlow,
}: ParentIntroBookingEligibilityInput): boolean {
  if (!hasAssignedTutor) return false;
  if (isHandoverFlow) return true;

  return enrollmentStatus === "assigned" || enrollmentStatus === "awaiting_tutor_acceptance";
}
