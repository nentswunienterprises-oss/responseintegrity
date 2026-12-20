import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";

export function ProofSandboxIntroBookingAction({ studentId }: { studentId: string | number }) {
  const queryClient = useQueryClient();
  const environment = useQuery({
    queryKey: ["proof-environment"],
    queryFn: async () => {
      const response = await fetch("/api/proof-environment", { cache: "no-store" });
      if (!response.ok) throw new Error("Proof environment unavailable");
      return response.json();
    },
    retry: false,
  });
  const startBooking = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/proof/sandbox-intro-booking", { studentId });
      return response.json();
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/tutor", "students", String(studentId), "workflow-state"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tutor/students/intro-session-details", studentId] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tutor/pod"] }),
      ]);
    },
  });

  const inCapabilityProof = environment.data?.vercelEnv === "preview" &&
    environment.data?.supabaseProjectRef === "jftlxeacphvbnhbsbpxc";
  if (!inCapabilityProof) return null;

  return (
    <div className="space-y-2 rounded-md border border-dashed border-primary/30 bg-muted/20 p-3">
      <p className="text-xs text-muted-foreground">
        Proof setup: the synthetic parent can open the intro booking here. You still confirm the appointment and complete the intro through the normal Specialist flow. This creates no response or coverage evidence.
      </p>
      <Button
        className="w-full"
        variant="outline"
        size="sm"
        disabled={startBooking.isPending || environment.isLoading}
        onClick={() => startBooking.mutate()}
      >
        {startBooking.isPending ? "Opening intro booking…" : "Start synthetic intro booking"}
      </Button>
      {startBooking.isError ? (
        <p className="text-xs text-destructive">
          {startBooking.error instanceof Error ? startBooking.error.message : "Could not start the intro booking."}
        </p>
      ) : null}
      {startBooking.isSuccess ? (
        <p className="text-xs text-muted-foreground">Booking opened. Confirm it above, then continue with the normal intro diagnosis.</p>
      ) : null}
    </div>
  );
}
