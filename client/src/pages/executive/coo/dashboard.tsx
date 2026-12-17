import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabaseClient";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { isUnauthorizedError } from "@/lib/authUtils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus, Users, Mail, Trash2, Archive, TrendingUp, ChevronDown, ChevronUp } from "lucide-react";
import { getQueryFn } from "@/lib/queryClient";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Link } from "react-router-dom";
import { CooDashboardIssueInbox } from "@/components/coo/CooDashboardIssueInbox";

function getOperatingStateBadgeClass(stateKey?: string) {
  switch (stateKey) {
    case "certified_live":
      return "bg-emerald-500/10 text-foreground border-emerald-500/25";
    case "sandbox_training":
      return "bg-sky-500/10 text-foreground border-sky-500/25";
    case "trial_validation":
      return "bg-amber-500/10 text-foreground border-amber-500/25";
    case "training_plant":
      return "bg-muted text-foreground border-border";
    case "misaligned":
      return "bg-rose-500/10 text-foreground border-rose-500/25";
    default:
      return "bg-muted text-muted-foreground border-border";
  }
}

const OPERATING_POD_SECTIONS = [
  {
    key: "training_plant",
    title: "Training Plant Pods",
    description: "Pods containing only Specialists still in pre-sandbox development states.",
  },
  {
    key: "sandbox_training",
    title: "Sandbox Training Pods",
    description: "Pods containing only Sandbox Specialists working with synthetic Sandbox families.",
  },
  {
    key: "trial_validation",
    title: "Trial Validation Pods",
    description: "Pods containing Specialists delivering bounded live validation to exactly two Trial families.",
  },
  {
    key: "certified_live",
    title: "Certified Live Pods",
    description: "Pods containing only Certified Live Specialists carrying real operating responsibility.",
  },
  {
    key: "misaligned",
    title: "Misaligned Pods",
    description: "Pods mixing operating states. These should be reorganized, not treated as a normal pod class.",
  },
] as const;

export default function COODashboard() {
        // Helper functions for Select type compatibility
        const handleAffiliateTypeChange = (value: string) => setAffiliateType(value as 'person' | 'entity');
        const handleSchoolTypeChange = (value: string) => setSchoolType(value as '' | 'primary' | 'high');
      // Affiliate code/link generation UI state
      const [affiliateType, setAffiliateType] = useState<'person' | 'entity'>('person');
      const [personName, setPersonName] = useState("");
      const [entityName, setEntityName] = useState("");
      const [schoolType, setSchoolType] = useState<'primary' | 'high' | "">("");
      const [pipelineType, setPipelineType] = useState<'demand' | 'capacity'>('demand');
      const [campaignName, setCampaignName] = useState("");
      const [ownerUserId, setOwnerUserId] = useState("");
      const [ownerName, setOwnerName] = useState("");
      const { data: productionOwners = [] } = useQuery<any[]>({ queryKey: ["/api/coo/production-owners"] });
      const [generatedCode, setGeneratedCode] = useState("");
      const [generatedLink, setGeneratedLink] = useState("");
      const [creatingAffiliate, setCreatingAffiliate] = useState(false);
      const [affiliateError, setAffiliateError] = useState("");

      // Affiliate code/link creation handler
      const handleCreateAffiliate = async () => {
        setCreatingAffiliate(true);
        setAffiliateError("");
        try {
          // Prefer the Supabase bearer token when available, but keep the
          // server session cookie authoritative so COO tools remain usable
          // during emergency DB continuity and Preview smoke validation.
          const { data: sessionData } = await supabase.auth.getSession();
          const accessToken = sessionData?.session?.access_token;
          // Call backend API to create affiliate code
          const body = {
            type: affiliateType,
            personName: affiliateType === 'person' ? personName : undefined,
            entityName: affiliateType === 'entity' ? entityName : undefined,
            schoolType: affiliateType === 'entity' ? schoolType : undefined,
            pipelineType,
            campaignName: campaignName || undefined,
            ownerUserId: ownerUserId || undefined,
            ownerType: ownerUserId ? "contributor" : "campaign",
            ownerName: ownerName || undefined,
          };
          const { API_URL } = await import("@/lib/config");
          const headers: Record<string, string> = {
            "Content-Type": "application/json",
          };
          if (accessToken) {
            headers.Authorization = `Bearer ${accessToken}`;
          }
          const res = await fetch(`${API_URL}/api/coo/create-affiliate-code`, {
            method: "POST",
            headers,
            credentials: "include",
            body: JSON.stringify(body)
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.message || "Failed to create affiliate");
          setGeneratedCode(data.code);
          setGeneratedLink(data.link);
        } catch (err: any) {
          setAffiliateError(err.message || "Unknown error");
        }
        setCreatingAffiliate(false);
      };
    // Delete pilot request mutation
    const deletePilotRequestMutation = useMutation({
      mutationFn: async ({ id, type }: { id: string, type: 'leadership' | 'early' }) => {
        const endpoint = type === 'leadership'
          ? `/api/coo/leadership-pilot-requests/${id}`
          : `/api/coo/earlyintervention-requests/${id}`;
        return await apiRequest("DELETE", endpoint);
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/coo/leadership-pilot-requests"] });
        queryClient.invalidateQueries({ queryKey: ["/api/coo/earlyintervention-requests"] });
        toast({ title: "Pilot request deleted!" });
      },
      onError: () => {
        toast({ title: "Failed to delete pilot request", variant: "destructive" });
      },
    });
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const [showPodForm, setShowPodForm] = useState(false);
  const [podName, setPodName] = useState("");
  const [showDeletedPods, setShowDeletedPods] = useState(false);
  const [expandedSalesStats, setExpandedSalesStats] = useState(false);

  // Fetch all pods
  const { data: pods = [], isLoading: podsLoading, error: podsError } = useQuery<any[]>({
    queryKey: ["/api/coo/pods"],
    enabled: isAuthenticated && !authLoading,
  });

  // Fetch deleted pods
  const { data: deletedPods = [] } = useQuery<any[]>({
    queryKey: ["/api/coo/deleted-pods"],
    enabled: showDeletedPods && isAuthenticated && !authLoading,
  });

  const { data: podOperatingOverview = [] } = useQuery<any[]>({
    queryKey: ["/api/coo/pods/operating-overview"],
    enabled: isAuthenticated && !authLoading,
  });

  // Fetch all TDs
  const { data: tds = [], isLoading: tdsLoading, error: tdsError } = useQuery<any[]>({
    queryKey: ["/api/coo/tds"],
    enabled: isAuthenticated && !authLoading,
  });

  // Fetch sales stats
  const { data: salesStats = null, isLoading: salesStatsLoading } = useQuery<any>({
    queryKey: ["/api/coo/sales-stats"],
    enabled: isAuthenticated && !authLoading,
    retry: false,
  });

  // Fetch leadership pilot requests for COO
  const { data: leadershipRequests = [], isLoading: leadershipLoading } = useQuery<any[]>({
    queryKey: ["/api/coo/leadership-pilot-requests"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    enabled: isAuthenticated && !authLoading,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  // Fetch early intervention pilot requests for COO
  const { data: earlyInterventionRequests = [], isLoading: earlyInterventionLoading } = useQuery<any[]>({
    queryKey: ["/api/coo/earlyintervention-requests"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    enabled: isAuthenticated && !authLoading,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      toast({
        title: "Unauthorized",
        description: "You are logged out. Logging in again...",
        variant: "destructive",
      });
      setTimeout(() => {
        window.location.href = "/";
      }, 500);
    }
  }, [isAuthenticated, authLoading, toast]);

  useEffect(() => {
    if (podsError && isUnauthorizedError(podsError)) {
      toast({
        title: "Unauthorized",
        description: "You are logged out. Logging in again...",
        variant: "destructive",
      });
      setTimeout(() => {
        window.location.href = "/";
      }, 500);
    }
  }, [podsError, toast]);

  useEffect(() => {
    if (tdsError && isUnauthorizedError(tdsError)) {
      toast({
        title: "Unauthorized",
        description: "You are logged out. Logging in again...",
        variant: "destructive",
      });
      setTimeout(() => {
        window.location.href = "/";
      }, 500);
    }
  }, [tdsError, toast]);

  // Fetch all role permissions
  const { data: rolePermissions = [], isLoading: permissionsLoading } =
    useQuery<any[]>({
      queryKey: ["/api/coo/role-permissions"],
    });

  // Create pod mutation
  const createPodMutation = useMutation({
    mutationFn: async (podName: string) => {
      return await apiRequest("POST", "/api/coo/pods", {
        podName,
        podType: "training",
        status: "active",
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/coo/pods"] });
      toast({ title: "Pod created successfully!" });
      setPodName("");
      setShowPodForm(false);
    },
    onError: () => {
      toast({ title: "Failed to create pod", variant: "destructive" });
    },
  });

  // Add TD email mutation - no longer used after UI removal

  const podCards = pods.map((pod: any) => {
    const podType = (pod as any).pod_type || pod.podType || 'training';
    const vehicle = (pod as any).vehicle || '4_seater';
    const tdId = (pod as any).td_id || pod.tdId;
    const operatingOverview = podOperatingOverview.find((entry: any) => entry.podId === pod.id);
    const typeDisplay = podType === 'trial' ? 'Trial' : podType === 'training' ? 'Training' : 'Paid';
    const vehicleDisplay = vehicle.replace('_', '-').replace('seater', 'Seater');
    const assignedTD = tdId ? tds.find((td: any) => td.id === tdId) : null;

    return {
      pod,
      operatingOverview,
      podType,
      typeDisplay,
      vehicleDisplay,
      assignedTD,
    };
  });

  // Assign TD to pod mutation
  const assignTDMutation = useMutation({
    mutationFn: async ({
      tdId,
      podId,
      currentPodId,
    }: {
      tdId: string;
      podId: string;
      currentPodId?: string;
    }) => {
      // Check if TD is already assigned to this pod
      if (currentPodId === podId) {
        throw new Error("TD already assigned to this pod");
      }
      return await apiRequest("POST", "/api/coo/assign-td", {
        tdId,
        podId,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/coo/tds"] });
      queryClient.invalidateQueries({ queryKey: ["/api/coo/pods"] });
      toast({ title: "TD assigned to pod!" });
    },
    onError: (error: Error) => {
      if (error.message === "TD already assigned to this pod") {
        toast({ title: "TD already assigned to this pod", variant: "default" });
      } else {
        toast({ title: "Failed to assign TD", variant: "destructive" });
      }
    },
  });

  // Delete pod mutation
  const deletePodMutation = useMutation({
    mutationFn: async (podId: string) => {
      return await apiRequest("DELETE", `/api/coo/pods/${podId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/coo/pods"] });
      queryClient.invalidateQueries({ queryKey: ["/api/coo/tds"] });
      queryClient.invalidateQueries({ queryKey: ["/api/coo/deleted-pods"] });
      toast({ title: "Pod deleted successfully!" });
    },
    onError: () => {
      toast({ title: "Failed to delete pod", variant: "destructive" });
    },
  });

  // Affiliate Card Component
  const AffiliateCard = ({ affiliate }: { affiliate: any }) => {
    const [expanded, setExpanded] = useState(false);
    const [encounters, setEncounters] = useState<any[]>([]);
    const [leads, setLeads] = useState<any[]>([]);
    const [closes, setCloses] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);

    const loadAffiliateData = async () => {
      if (expanded) {
        setExpanded(false);
        return;
      }

      setLoading(true);
      try {
        // Check if this is organic traffic
        if (affiliate.isOrganic) {
          const [leadRes, closeRes] = await Promise.all([
            fetch(`/api/organic/leads`, { credentials: 'include' }),
            fetch(`/api/organic/closes`, { credentials: 'include' }),
          ]);

          const leadData = await leadRes.json();
          const closeData = await closeRes.json();

          setEncounters([]);
          setLeads(leadData || []);
          setCloses(closeData || []);
        } else {
          // Fetch affiliate-specific data
          const [encRes, leadRes, closeRes] = await Promise.all([
            fetch(`/api/affiliate/${affiliate.id}/encounters`, { credentials: 'include' }),
            fetch(`/api/affiliate/${affiliate.id}/leads`, { credentials: 'include' }),
            fetch(`/api/affiliate/${affiliate.id}/closes`, { credentials: 'include' }),
          ]);

          const encData = await encRes.json();
          const leadData = await leadRes.json();
          const closeData = await closeRes.json();

          setEncounters(encData || []);
          setLeads(leadData || []);
          setCloses(closeData || []);
        }
        setExpanded(true);
      } catch (error) {
        console.error("Error loading affiliate data:", error);
        toast({ title: "Failed to load affiliate data", variant: "destructive" });
      } finally {
        setLoading(false);
      }
    };

    return (
      <Card className="border cursor-pointer hover:shadow-md transition-shadow">
        <CardHeader 
          onClick={loadAffiliateData}
          className="hover:bg-gray-50"
        >
          <div className="flex items-center justify-between">
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <CardTitle className="text-lg">{affiliate.name}</CardTitle>
                {affiliate.isOrganic && (
                  <Badge variant="secondary" className="text-xs">Organic</Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-1">{affiliate.email}</p>
            </div>
            <div className="flex items-center gap-4 text-right">
              <div>
                <p className="text-2xl font-bold">{affiliate.totalLeads}</p>
                <p className="text-xs text-muted-foreground">Leads</p>
              </div>
              <div>
                <p className="text-2xl font-bold text-green-600">{affiliate.totalCloses}</p>
                <p className="text-xs text-muted-foreground">Closes</p>
              </div>
              <div className="text-right">
                <p className="text-2xl font-bold">{affiliate.conversionRate}%</p>
                <p className="text-xs text-muted-foreground">Conv.</p>
              </div>
              {expanded ? (
                <ChevronUp className="w-5 h-5 text-muted-foreground" />
              ) : (
                <ChevronDown className="w-5 h-5 text-muted-foreground" />
              )}
            </div>
          </div>
        </CardHeader>

        {expanded && (
          <CardContent className="space-y-6 pt-4 border-t">
            {loading ? (
              <p className="text-muted-foreground">Loading data...</p>
            ) : (
              <>
                {/* Encounters Section */}
                {encounters.length > 0 && (
                  <div className="space-y-3">
                    <h3 className="font-semibold text-sm">Encounters ({encounters.length})</h3>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {encounters.map((enc: any) => (
                        <div key={enc.id} className="p-3 bg-gray-50 rounded text-sm">
                          <p className="font-medium">{enc.parent_name}</p>
                          <p className="text-xs text-muted-foreground">{enc.parent_email || enc.parent_phone}</p>
                          {enc.date_met && (
                            <p className="text-xs text-muted-foreground mt-1">
                              {new Date(enc.date_met).toLocaleDateString()}
                            </p>
                          )}
                          {enc.status && (
                            <Badge variant="outline" className="mt-2 text-xs">
                              {enc.status}
                            </Badge>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Leads Section */}
                {leads.length > 0 && (
                  <div className="space-y-3 pt-4 border-t">
                    <h3 className="font-semibold text-sm">Leads ({leads.length})</h3>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {leads.map((lead: any) => (
                        <div key={lead.id} className="border border-border/60 bg-muted/20 p-3 text-sm">
                          <p className="font-medium">Lead #{lead.id?.slice(0, 8)}</p>
                          {lead.tracking_source && (
                            <Badge variant="secondary" className="text-xs">
                              {lead.tracking_source}
                            </Badge>
                          )}
                          <p className="text-xs text-muted-foreground mt-2">
                            {new Date(lead.created_at).toLocaleDateString()}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Closes Section */}
                {closes.length > 0 && (
                  <div className="space-y-3 pt-4 border-t">
                    <h3 className="font-semibold text-sm">Closes ({closes.length})</h3>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {closes.map((close: any) => (
                        <div key={close.id} className="border border-border/60 bg-muted/20 p-3 text-sm">
                          <p className="font-medium">Close #{close.id?.slice(0, 8)}</p>
                          <Badge className="bg-green-600 text-xs">Converted</Badge>
                          <p className="text-xs text-muted-foreground mt-2">
                            {new Date(close.created_at).toLocaleDateString()}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {encounters.length === 0 && leads.length === 0 && closes.length === 0 && (
                  <p className="text-center text-muted-foreground py-4">No data recorded yet</p>
                )}
              </>
            )}
          </CardContent>
        )}
      </Card>
    );
  };

  return (
      <div className="space-y-8">
        {/* Contribution Integrity quick launch */}
        <section>
          <Card className="rounded-none border-border/70 bg-background">
            <CardHeader>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle>Contribution Integrity</CardTitle>
                  <p className="text-sm text-muted-foreground">
                    Open the executive command rhythm system for role onboarding, weekly records, and contribution review.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Link to="/executive/coo/command-rhythm">
                    <Button>Open Command Rhythm</Button>
                  </Link>
                </div>
              </div>
            </CardHeader>
          </Card>
        </section>
        {/* COO Issue Inbox — above Pilot Considerations */}
        <CooDashboardIssueInbox enabled={isAuthenticated && !authLoading} />
        {/* Grade Monitoring System Link - hidden */}
        {false && <section>
          <Card className="mb-4">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between w-full gap-2">
                  <h3 className="text-lg font-semibold flex-1">Academic Compliance & Grade Monitoring</h3>
                  <Button 
                    size="sm" 
                    variant="default" 
                    onClick={() => window.location.href = '/executive/coo/grade-monitoring'}
                    className="w-full sm:w-auto"
                  >
                    Go to Grade Monitoring System
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-muted-foreground text-sm">Protect institutional credibility, maintain Specialist standards, automate compliance actions, and maintain trust with schools.</p>
            </CardContent>
          </Card>
        </section>}
        {/* Sales & Affiliates Section - hidden */}
        {false && <section>
          <h2 className="text-xl sm:text-2xl font-bold mb-4 sm:mb-6">Affiliate Sales</h2>
          
          {salesStatsLoading ? (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                Loading affiliate data...
              </CardContent>
            </Card>
          ) : salesStats && salesStats.affiliateDetails && salesStats.affiliateDetails.length > 0 ? (
            <div className="space-y-3">
              {salesStats.affiliateDetails.map((aff: any) => (
                <AffiliateCard key={aff.id} affiliate={aff} />
              ))}
            </div>
          ) : (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                No affiliates yet.
              </CardContent>
            </Card>
          )}
        </section>}

        {/* Pods Section - VIEW ONLY */}
        {/* Pilot Considerations Section - ALL PILOT SUBMISSIONS */}
        <section>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 sm:mb-6">
            <h2 className="text-xl sm:text-2xl font-bold">Pilot Considerations</h2>
            <p className="text-xs sm:text-sm text-muted-foreground">
              All pilot program submissions are shown below.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {[...(leadershipRequests || []), ...(earlyInterventionRequests || [])].map((r: any) => {
              const type = leadershipRequests.some((req: any) => req.id === r.id) ? 'leadership' : 'early';
              return (
                <Card key={r.id} className="relative">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <TrendingUp className="w-5 h-5 text-primary" />
                      {r.school_name || r.schoolName || 'School name missing'}
                    </CardTitle>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="absolute top-2 right-2"
                      onClick={() => deletePilotRequestMutation.mutate({ id: r.id, type })}
                      aria-label="Delete pilot request"
                      disabled={deletePilotRequestMutation.status === 'pending'}
                    >
                      <Trash2 className="w-5 h-5 text-destructive" />
                    </Button>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between">
                        <span className="font-medium">Contact Full Name:</span>
                        <span className="text-muted-foreground">{r.contact_person_name || r.contactName || r.submitter_name || r.submitterName || 'N/A'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="font-medium">Role:</span>
                        <span className="text-muted-foreground">{r.contact_person_role || r.contactRole || r.submitter_role || r.submitterRole || 'N/A'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="font-medium">Phone:</span>
                        <span className="text-muted-foreground">{r.contact_person_phone || r.phone || 'N/A'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="font-medium">Email:</span>
                        <span className="text-muted-foreground">{r.email || 'N/A'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="font-medium">Submitted:</span>
                        <span className="text-muted-foreground">{r.submitted_at ? new Date(r.submitted_at).toLocaleDateString() : 'N/A'}</span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          {(leadershipLoading || earlyInterventionLoading) && (
            <CardContent className="py-4 text-center text-muted-foreground">Loading pilot requests...</CardContent>
          )}
          {!leadershipLoading && !earlyInterventionLoading && ([...(leadershipRequests || []), ...(earlyInterventionRequests || [])].length === 0) && (
            <CardContent className="py-4 text-center text-muted-foreground">No pilot requests yet.</CardContent>
          )}
        </section>
        {/* Pods Section - VIEW ONLY */}
        <section>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 sm:mb-6">
            <h2 className="text-xl sm:text-2xl font-bold">Pods</h2>
            <p className="text-xs sm:text-sm text-muted-foreground">
              View all active pods. Manage pods in Pod Management tab.
            </p>
          </div>
          {podsLoading ? (
            <Card>
              <CardContent className="py-6 text-center text-muted-foreground">Loading pods...</CardContent>
            </Card>
          ) : pods.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                No pods created yet. Create your first pod to get started!
              </CardContent>
            </Card>
          ) : (
            <>
            <div className="space-y-6">
              {OPERATING_POD_SECTIONS.map((section) => {
                const sectionPods = podCards.filter(
                  ({ operatingOverview }) => (operatingOverview?.operatingState?.key || "empty") === section.key
                );

                if (sectionPods.length === 0) return null;

                return (
                  <div key={section.key} className="space-y-3">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2">
                        <h3 className="text-lg font-semibold">{section.title}</h3>
                        <Badge className={getOperatingStateBadgeClass(section.key)}>{sectionPods.length}</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">{section.description}</p>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      {sectionPods.map(({ pod, podType, operatingOverview, typeDisplay, vehicleDisplay, assignedTD }) => (
                        <Link key={pod.id} to={`/coo/pods/${pod.id}`} className="block">
                          <Card
                            data-testid={`card-pod-${pod.id}`}
                            className={`transition-all hover:border-primary/50 hover:shadow-md ${
                              section.key === "misaligned" ? "border-rose-500/25 bg-rose-500/10" : ""
                            }`}
                          >
                            <CardHeader>
                              <CardTitle className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-2 min-w-0">
                                  <Users className="w-5 h-5 text-primary shrink-0" />
                                  <span className="truncate">{pod.pod_name || pod.podName}</span>
                                </span>
                                <span className="text-xs font-medium text-primary shrink-0">Open pod</span>
                              </CardTitle>
                            </CardHeader>
                            <CardContent>
                              <div className="space-y-2 text-sm">
                                <div className="flex justify-between">
                                  <span className="font-medium">Status:</span>
                                  <Badge variant={pod.status === 'active' ? 'default' : 'secondary'}>
                                    {pod.status}
                                  </Badge>
                                </div>
                                <div className="flex justify-between">
                                  <span className="font-medium">Commercial Type:</span>
                                  <span className="text-muted-foreground">{typeDisplay}</span>
                                </div>
                                <div className="flex justify-between items-start gap-3">
                                  <span className="font-medium">Operating State:</span>
                                  <div className="text-right">
                                    <Badge className={getOperatingStateBadgeClass(operatingOverview?.operatingState?.key)}>
                                      {operatingOverview?.operatingState?.label || "Loading"}
                                    </Badge>
                                  </div>
                                </div>
                                <div className="flex justify-between">
                                  <span className="font-medium">{podType === "trial" ? "Student assignment:" : "Vehicle:"}</span>
                                  <span className="text-muted-foreground">{podType === "trial" ? "No Sandbox students" : vehicleDisplay}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="font-medium">TD Assigned:</span>
                                  <span className="text-muted-foreground">
                                    {assignedTD ? (assignedTD.name || assignedTD.email) : 'Not assigned'}
                                  </span>
                                </div>
                                {operatingOverview && (
                                  <>
                                    <div className="flex justify-between">
                                      <span className="font-medium">Specialist Mix:</span>
                                      <span className="text-right text-muted-foreground">
                                        Live {operatingOverview.tutorModeCounts?.certified_live || 0} • Trial {operatingOverview.tutorModeCounts?.trial || 0} • Sandbox {operatingOverview.tutorModeCounts?.sandbox || 0} • Training {((operatingOverview.tutorModeCounts?.training || 0) + (operatingOverview.tutorModeCounts?.applicant || 0) + (operatingOverview.tutorModeCounts?.watchlist || 0) + (operatingOverview.tutorModeCounts?.suspended || 0))}
                                      </span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="font-medium">Assignments:</span>
                                      <span className="text-right text-muted-foreground">
                                        Live {operatingOverview.assignmentCounts?.liveParents || 0} • Sandbox {operatingOverview.assignmentCounts?.sandboxParents || 0}
                                      </span>
                                    </div>
                                    {section.key === "misaligned" ? (
                                      <p className="border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                                        This Pod is mixing operating states. Split Specialists into state-pure Pods.
                                      </p>
                                    ) : null}
                                  </>
                                )}
                              </div>
                            </CardContent>
                          </Card>
                        </Link>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid gap-4 sm:grid-cols-2 hidden">
              {pods.map((pod: any) => {
                const podType = (pod as any).pod_type || pod.podType || 'training';
                const vehicle = (pod as any).vehicle || '4_seater';
                const tdId = (pod as any).td_id || pod.tdId;
                const operatingOverview = podOperatingOverview.find((entry: any) => entry.podId === pod.id);
                // Format display values
                const typeDisplay = podType === 'trial' ? 'Trial' : podType === 'training' ? 'Training' : 'Paid';
                const vehicleDisplay = vehicle.replace('_', '-').replace('seater', 'Seater');
                // Find TD name if assigned
                const assignedTD = tdId ? tds.find((td: any) => td.id === tdId) : null;
                return (
                  <Link key={pod.id} to={`/coo/pods/${pod.id}`} className="block">
                    <Card
                      data-testid={`card-pod-${pod.id}`}
                      className="transition-all hover:border-primary/50 hover:shadow-md"
                    >
                      <CardHeader>
                        <CardTitle className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 min-w-0">
                            <Users className="w-5 h-5 text-primary shrink-0" />
                            <span className="truncate">{pod.pod_name || pod.podName}</span>
                          </span>
                          <span className="text-xs font-medium text-primary shrink-0">Open pod</span>
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="space-y-2 text-sm">
                          <div className="flex justify-between">
                            <span className="font-medium">Status:</span>
                            <Badge variant={pod.status === 'active' ? 'default' : 'secondary'}>
                              {pod.status}
                            </Badge>
                          </div>
                          <div className="flex justify-between">
                            <span className="font-medium">Commercial Type:</span>
                            <span className="text-muted-foreground">{typeDisplay}</span>
                          </div>
                          <div className="flex justify-between items-start gap-3">
                            <span className="font-medium">Operating State:</span>
                            <div className="text-right">
                              <Badge className={getOperatingStateBadgeClass(operatingOverview?.operatingState?.key)}>
                                {operatingOverview?.operatingState?.label || "Loading"}
                              </Badge>
                            </div>
                          </div>
                          <div className="flex justify-between">
                            <span className="font-medium">{podType === "trial" ? "Student assignment:" : "Vehicle:"}</span>
                            <span className="text-muted-foreground">{podType === "trial" ? "No Sandbox students" : vehicleDisplay}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="font-medium">TD Assigned:</span>
                            <span className="text-muted-foreground">
                              {assignedTD ? (assignedTD.name || assignedTD.email) : 'Not assigned'}
                            </span>
                          </div>
                          {operatingOverview && (
                            <>
                              <div className="flex justify-between">
                                <span className="font-medium">Specialist Mix:</span>
                                <span className="text-right text-muted-foreground">
                                  Live {operatingOverview.tutorModeCounts?.certified_live || 0} • Trial {operatingOverview.tutorModeCounts?.trial || 0} • Sandbox {operatingOverview.tutorModeCounts?.sandbox || 0} • Training {((operatingOverview.tutorModeCounts?.training || 0) + (operatingOverview.tutorModeCounts?.applicant || 0) + (operatingOverview.tutorModeCounts?.watchlist || 0) + (operatingOverview.tutorModeCounts?.suspended || 0))}
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span className="font-medium">Assignments:</span>
                                <span className="text-right text-muted-foreground">
                                  Live {operatingOverview.assignmentCounts?.liveParents || 0} • Sandbox {operatingOverview.assignmentCounts?.sandboxParents || 0}
                                </span>
                              </div>
                            </>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                );
              })}
            </div>
            </>
          )}
        </section>

        {/* Territory Directors Section - VIEW ONLY */}
        <section>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 sm:mb-6">
            <h2 className="text-xl sm:text-2xl font-bold">Territory Directors</h2>
            <p className="text-xs sm:text-sm text-muted-foreground">
              View all TDs and their pod assignments. Manage in Pod Management tab.
            </p>
          </div>

          {tdsLoading ? (
            <p className="text-muted-foreground">Loading TDs...</p>
          ) : tds.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                No Territory Directors yet.
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4">
              {tds.map((td: any) => {
                // Find assigned pod
                const assignedPod = pods.find((p: any) => (p as any).td_id === td.id || p.tdId === td.id);
                
                return (
                  <Card key={td.id} data-testid={`card-td-${td.id}`}>
                    <CardContent className="py-3 sm:py-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-sm sm:text-base truncate">{td.name || td.email}</p>
                          <p className="text-xs sm:text-sm text-muted-foreground truncate">
                            {td.email}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          {assignedPod ? (
                            <div className="text-left sm:text-right">
                              <Badge className="bg-green-600 hover:bg-green-700 text-xs" data-testid={`badge-assigned-${td.id}`}>
                                Assigned
                              </Badge>
                              <p className="text-xs text-muted-foreground mt-1">
                                {(assignedPod as any).pod_name || assignedPod.podName}
                              </p>
                            </div>
                          ) : (
                            <Badge variant="outline" className="text-xs">Not Assigned</Badge>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        {/* COO Affiliate Code/Link Generation UI */}
        <section>
          <Card className="mb-4">
            <CardHeader>
              <CardTitle>Generate Production Link</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-4">
                <div>
                  <Label>Production Owner</Label>
                  <Select value={ownerUserId || "campaign"} onValueChange={(value) => setOwnerUserId(value === "campaign" ? "" : value)}>
                    <SelectTrigger className="mt-1">
                      <SelectValue placeholder="Select contributor or campaign" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="campaign">Campaign / source</SelectItem>
                      {productionOwners.map((owner) => (
                        <SelectItem key={owner.id} value={owner.id}>{owner.name} ({owner.email})</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {!ownerUserId && <Input value={ownerName} onChange={e => setOwnerName(e.target.value)} placeholder="Campaign or source name" className="mt-2" />}
                </div>
                <div>
                  <Label>Production Pipeline</Label>
                  <Select value={pipelineType} onValueChange={(value) => setPipelineType(value as 'demand' | 'capacity')}>
                    <SelectTrigger className="mt-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="demand">Demand</SelectItem>
                      <SelectItem value="capacity">Capacity</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Campaign Name (optional)</Label>
                  <Input value={campaignName} onChange={e => setCampaignName(e.target.value)} placeholder="Campaign identifier" className="mt-1" />
                </div>
                <div>
                  <Label>Affiliate Type</Label>
                  <Select value={affiliateType} onValueChange={handleAffiliateTypeChange}>
                    <SelectTrigger className="mt-1">
                      <SelectValue placeholder="Select type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="person">Person</SelectItem>
                      <SelectItem value="entity">Entity</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {affiliateType === "person" ? (
                  <div>
                    <Label>Person Name</Label>
                    <Input value={personName} onChange={e => setPersonName(e.target.value)} placeholder="Enter person name" className="mt-1" />
                  </div>
                ) : (
                  <>
                    <div>
                      <Label>Entity Name</Label>
                      <Input value={entityName} onChange={e => setEntityName(e.target.value)} placeholder="Enter entity name" className="mt-1" />
                    </div>
                    <div>
                      <Label>School Type</Label>
                      <Select value={schoolType} onValueChange={handleSchoolTypeChange}>
                        <SelectTrigger className="mt-1">
                          <SelectValue placeholder="Select school type" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="primary">Primary</SelectItem>
                          <SelectItem value="high">High</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </>
                )}
                <Button onClick={handleCreateAffiliate} disabled={creatingAffiliate} className="w-full">
                  {creatingAffiliate ? "Generating..." : "Generate Code & Link"}
                </Button>
                {affiliateError && <p className="text-destructive text-sm mt-2">{affiliateError}</p>}
                {generatedCode && (
                  <div className="mt-4">
                    <Label>Production Link Code</Label>
                    <Input value={generatedCode} readOnly className="mt-1" />
                  </div>
                )}
                {generatedLink && (
                  <div className="mt-2">
                    <Label>Canonical Production Link</Label>
                    <Input value={generatedLink} readOnly className="mt-1" />
                    <p className="mt-2 text-xs text-muted-foreground">
                      Owner: {ownerUserId
                        ? productionOwners.find((owner) => owner.id === ownerUserId)?.name || "Selected contributor"
                        : ownerName || "Campaign / source"} · Pipeline: {pipelineType}
                    </p>
                  </div>
                )}
                {/* Track Leads Button */}
                <Button variant="outline" className="w-full mt-6" onClick={() => window.location.href = '/executive/coo/track-leads'}>
                  Track Leads
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>
      </div>
  );
}
