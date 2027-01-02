import type { SandboxNextAction } from "@shared/sandboxNextAction";

const title:Record<SandboxNextAction["status"],string>={
 ready:"Recommended next session",
 booking_needed:"Recommended next booking",
 blocked:"Coverage route needs review",
 complete:"Development coverage established",
 unavailable:"Next session could not be verified",
};
export function SandboxNextActionCard({action,graduation=false}:{action?:SandboxNextAction|null;graduation?:boolean}){
 if(!action)return null;
 return (
  <section aria-live="polite" data-testid={graduation?"sandbox-graduation-next-action":"sandbox-next-action"} className="rounded-xl border border-primary/20 bg-background p-4 text-sm space-y-2">
   <p className="text-xs uppercase tracking-wide text-muted-foreground">{graduation?"Final-run plan · after remaining Training requirements":"What to do next"}</p>
   <h3 className="font-semibold">{graduation&&action.status==="complete"?"Final-run evidence established":graduation&&action.status==="blocked"?"Final-run route needs review":title[action.status]}</h3>
   {action.studentName&&action.topic?<p className="font-medium">{action.studentName} · {action.topic}{action.phase?` · ${action.phase}`:""}</p>:null}
   <p>{action.step}</p>
   <p className="text-xs text-muted-foreground">{action.reason}</p>
   {action.coverageKeys?.length?<p className="text-xs text-muted-foreground">Relevant remaining requirements: {action.coverageKeys.map(key=>key.split(":").slice(1).join(": ").replace(/_/g," ")).join(", ")}.</p>:null}
  </section>
 );
}
