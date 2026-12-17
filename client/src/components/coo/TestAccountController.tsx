import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { PARENT_TEST_STATES, SPECIALIST_TEST_STATES, testPreset, type TestAccountRole } from "@shared/testAccountPresets";

type Account = { id: string; role: TestAccountRole; state: string; label: string; email: string; status: string; next: string; createdAt: string };
type Inventory = { enabled: boolean; accounts: Account[] };
export function TestAccountController({ enabled }: { enabled: boolean }) {
  const cache = useQueryClient();
  const query = useQuery<Inventory>({ queryKey: ["/api/coo/test-accounts"], enabled, staleTime: 0 });
  const [role, setRole] = useState<TestAccountRole>("tutor");
  const [state, setState] = useState("sandbox_coverage");
  const [label, setLabel] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [result, setResult] = useState<Account | null>(null);
  const [copied, setCopied] = useState(false);
  const requestId = useRef<string | null>(null);
  const preset = testPreset(role, state);
  const states = role === "tutor" ? SPECIALIST_TEST_STATES : PARENT_TEST_STATES;
  const mutation = useMutation({
    mutationFn: async () => {
      requestId.current ||= crypto.randomUUID();
      return (await apiRequest("POST", "/api/coo/test-accounts", { requestId: requestId.current, role, state, label: label.trim(), email: email.trim(), password })).json() as Promise<Account>;
    },
    onSuccess: async account => {
      setResult(account); setEmail(""); setPassword(""); requestId.current = null;
      await cache.invalidateQueries({ queryKey: ["/api/coo/test-accounts"] });
    },
    onError: () => { cache.invalidateQueries({ queryKey: ["/api/coo/test-accounts"] }); },
  });
  const resetRequest = () => { requestId.current = null; setResult(null); mutation.reset(); setCopied(false); };
  if (query.isLoading || (!query.error && !query.data?.enabled)) return null;
  if (query.error) return <Card><CardHeader><CardTitle>Test Account Controller</CardTitle></CardHeader><CardContent>
    <p className="text-sm text-destructive" role="alert">{query.error.message}</p>
    <Button variant="outline" onClick={() => query.refetch()}>Retry loading</Button>
  </CardContent></Card>;
  return <Card className="rounded-none">
    <CardHeader><div className="flex flex-wrap items-center gap-3"><CardTitle>Test Account Controller</CardTitle><Badge variant="outline">Proof only</Badge></div>
      <p className="text-sm text-muted-foreground">Create a fresh test account at a specific checkpoint. Earlier prerequisites are prepared automatically; the selected task stays open.</p>
    </CardHeader>
    <CardContent className="space-y-5">
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); mutation.mutate(); }}>
        <fieldset disabled={mutation.isPending} className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="test-role">Account type</Label><Select value={role} onValueChange={v => { resetRequest(); setRole(v as TestAccountRole); setState(v === "tutor" ? "sandbox_coverage" : "enrollment"); }}>
            <SelectTrigger id="test-role"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="tutor">Specialist</SelectItem><SelectItem value="parent">Parent</SelectItem></SelectContent>
          </Select></div>
          <div className="space-y-2"><Label htmlFor="test-label">Test label</Label><Input id="test-label" value={label} maxLength={60} required placeholder="e.g. Sandbox coverage review" onChange={e => { resetRequest(); setLabel(e.target.value); }} /></div>
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="test-email">Sign-in email</Label><Input id="test-email" type="email" autoComplete="off" maxLength={254} value={email} required placeholder="e.g. sandbox-specialist@example.com" onChange={e => { resetRequest(); setEmail(e.target.value); }} />
            <p className="text-xs text-muted-foreground">This is the account’s sign-in email. Choose an address not already used in Proof; test accounts are auto-confirmed and no email is sent.</p></div>
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="test-state">Starting state</Label><Select value={state} onValueChange={v => { resetRequest(); setState(v); }}>
            <SelectTrigger id="test-state" className="h-auto min-h-10 text-left [&>span]:whitespace-normal"><SelectValue /></SelectTrigger><SelectContent>{states.map(p => <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>)}</SelectContent>
          </Select></div>
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="test-password">Test password</Label><Input id="test-password" type="password" autoComplete="new-password" minLength={12} maxLength={128} value={password} required onChange={e => setPassword(e.target.value)} />
            <p className="text-xs text-muted-foreground">Use at least 12 characters. Keep the password to sign in using a separate browser profile.</p></div>
        </fieldset>
        <div className="border p-4 text-sm space-y-2"><p className="font-medium">Prepared prerequisites</p>
          <ul className="list-disc pl-5">{preset?.prerequisites.map(item => <li key={item}>{item}</li>)}</ul>
          <p><span className="font-medium">Next task:</span> {preset?.next}</p>
        </div>
        <p className="text-xs text-muted-foreground">All accounts and setup records are synthetic. Payments make no processor charge. These setups help test the UI and continuation flows; they do not establish genuine qualification or acceptance evidence.</p>
        <Button type="submit" disabled={mutation.isPending || !label.trim() || !email.trim() || password.length < 12}>{mutation.isPending ? "Preparing account…" : "Create test account"}</Button>
      </form>
      {mutation.error && <p role="alert" className="text-sm text-destructive">{mutation.error.message}</p>}
      {result && <div role="status" className="border p-4 space-y-2 text-sm"><p className="font-medium">Test account prepared</p><p className="break-all">{result.email}</p><p>{result.next}</p>
        <Button variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(result.email); setCopied(true); } catch { setCopied(false); } }}>{copied ? "Email copied" : "Copy email"}</Button>
        <p className="text-xs text-muted-foreground">Open /login in a separate browser profile and use this email with your test password.</p>
      </div>}
      <details><summary className="cursor-pointer text-sm font-medium">Recent setups ({query.data?.accounts.length || 0})</summary>
        <div className="mt-3 space-y-3">{query.data?.accounts.length ? query.data.accounts.map(a => <div key={a.id} className="border p-3 text-sm space-y-1">
          <div className="flex flex-wrap gap-2 items-center"><span className="font-medium">{a.label}</span><Badge variant="outline">{a.status}</Badge></div><p>{testPreset(a.role, a.state)?.label}</p><p className="break-all text-muted-foreground">{a.email}</p>
        </div>) : <p className="text-sm text-muted-foreground">No test accounts created yet.</p>}</div>
      </details>
    </CardContent>
  </Card>;
}
