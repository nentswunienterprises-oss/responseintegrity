import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

type TutorSessionResponseInput = {
  action: string;
  scheduledStart?: string;
  timezone?: string;
};

type CreateTrainingSessionInput = {
  scheduledStart: string;
  scheduledEnd?: string;
  timezone: string;
};

type SessionIdInput = {
  sessionId: string;
};

type SubmitScheduledSessionRecordingInput = {
  sessionId: string;
  recordingUrl?: string;
  fileData?: string;
  fileName?: string;
  contentType?: string;
};

type RespondTrainingSessionInput = {
  sessionId: string;
  action: string;
  scheduledStart?: string;
  timezone?: string;
  reasonCodes?: string[];
  reasonNote?: string;
};

export function useScheduledSession(studentId) {
  return useQuery({
    queryKey: ["/api/tutor/students/intro-session-details", studentId],
    queryFn: async () => {
      if (!studentId) return null;
      const res = await apiRequest("GET", `/api/tutor/students/${studentId}/intro-session-details`);
      return await res.json();
    },
    enabled: !!studentId,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function useTutorRespondToSession(studentId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ action, scheduledStart, timezone }: TutorSessionResponseInput) => {
      const res = await apiRequest("POST", `/api/tutor/students/${studentId}/intro-session-response`, {
        action,
        scheduledStart,
        timezone,
      });
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tutor/students/intro-session-details", studentId] });
    },
  });
}

export function useTrainingSessions(studentId, enabled = true) {
  return useQuery({
    queryKey: ["/api/tutor/students/training-sessions", studentId],
    queryFn: async () => {
      if (!studentId) return { sessions: [], googleMeetConfigured: false };
      const res = await apiRequest("GET", `/api/tutor/students/${studentId}/training-sessions`);
      return await res.json();
    },
    enabled: !!studentId && enabled,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 10000,
    refetchIntervalInBackground: false,
  });
}

export function useCreateTrainingSession(studentId) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ scheduledStart, scheduledEnd, timezone }: CreateTrainingSessionInput) => {
      const res = await apiRequest("POST", `/api/tutor/students/${studentId}/training-sessions`, {
        scheduledStart,
        scheduledEnd,
        timezone,
      });
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tutor/students/training-sessions", studentId] });
    },
  });
}

export function useRetryScheduledSessionMeetSync(studentId) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ sessionId }: SessionIdInput) => {
      const res = await apiRequest("POST", `/api/tutor/students/${studentId}/scheduled-sessions/${sessionId}/retry-meet-sync`);
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tutor/students/intro-session-details", studentId] });
      queryClient.invalidateQueries({ queryKey: ["/api/tutor/students/training-sessions", studentId] });
    },
  });
}

export function useSubmitScheduledSessionRecording(studentId) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      sessionId,
      recordingUrl,
      fileData,
      fileName,
      contentType,
    }: SubmitScheduledSessionRecordingInput) => {
      const res = await apiRequest("POST", `/api/tutor/students/${studentId}/scheduled-sessions/${sessionId}/submit-recording`, {
        sessionId,
        recordingUrl,
        fileData,
        fileName,
        contentType,
      });
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tutor/students/training-sessions", studentId] });
      queryClient.invalidateQueries({ queryKey: ["/api/tutor/students/intro-session-details", studentId] });
    },
  });
}

export function useConfirmTrainingSession(studentId) {
  const queryClient = useQueryClient();
  const sessionsQueryKey = ["/api/tutor/students/training-sessions", studentId];

  return useMutation({
    mutationFn: async ({ sessionId }: SessionIdInput) => {
      const res = await apiRequest("POST", `/api/tutor/students/${studentId}/training-sessions/${sessionId}/confirm`);
      return await res.json();
    },
    onSuccess: (result: any) => {
      // Confirmation is authoritative as soon as the server returns the
      // updated booking. Reflect it immediately so the pending list and
      // Sandbox launch gate do not wait on a separate session-list refetch.
      if (result?.session?.id) {
        queryClient.setQueryData(sessionsQueryKey, (current: any) => {
          if (!current || !Array.isArray(current.sessions)) return current;
          return {
            ...current,
            sessions: current.sessions.map((session: any) =>
              String(session.id) === String(result.session.id)
                ? { ...session, ...result.session }
                : session,
            ),
          };
        });
      }
      return queryClient.invalidateQueries({ queryKey: sessionsQueryKey });
    },
  });
}

export function useRespondTrainingSession(studentId) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      sessionId,
      action,
      scheduledStart,
      timezone,
      reasonCodes,
      reasonNote,
    }: RespondTrainingSessionInput) => {
      const res = await apiRequest("POST", `/api/tutor/students/${studentId}/training-sessions/${sessionId}/respond`, {
        sessionId,
        action,
        scheduledStart,
        timezone,
        reasonCodes,
        reasonNote,
      });
      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tutor/students/training-sessions", studentId] });
    },
  });
}
