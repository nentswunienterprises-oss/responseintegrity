import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
export function TestAccountBanner() {
  const { user } = useAuth();
  const q = useQuery<{ syntheticTestSetup: boolean; state: string } | null>({
    queryKey: ["/api/test-account-context"], enabled: !!user?.id,
  });
  if (!q.data?.syntheticTestSetup) return null;
  return <div role="status" className="border border-amber-500/40 bg-amber-500/10 p-3 mb-4 text-sm">
    <strong>Synthetic test account.</strong> Prepared starting state: {q.data.state.replaceAll("_", " ")}. Setup prerequisites do not count as genuine acceptance evidence.
  </div>;
}
