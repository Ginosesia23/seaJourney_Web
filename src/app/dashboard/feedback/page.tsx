'use client';

import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { format } from 'date-fns';
import {
  AlertCircle,
  Bug,
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';

import { FeedbackThreadChat } from '@/components/dashboard/feedback-thread-chat';
import { track } from '@/lib/analytics';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import type { UserProfile } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useUser, useSupabase } from '@/supabase';
import { useDoc } from '@/supabase/database';
import {
  createFeedback,
  deleteFeedback,
  getAllFeedback,
  getUserFeedback,
  markFeedbackResponseAsRead,
  updateFeedback,
  type Feedback,
  type FeedbackStatus,
  type FeedbackType,
} from '@/supabase/database/queries';

const feedbackSchema = z.object({
  type: z.enum(['bug', 'feature', 'other'], {
    required_error: 'Please select a feedback type.',
  }),
  subject: z
    .string()
    .min(3, { message: 'Subject must be at least 3 characters long.' })
    .max(200, { message: 'Subject must be less than 200 characters.' }),
  message: z
    .string()
    .min(10, { message: 'Message must be at least 10 characters long.' })
    .max(5000, { message: 'Message must be less than 5000 characters.' }),
});

type FeedbackFormValues = z.infer<typeof feedbackSchema>;

const feedbackTypeLabels: Record<
  FeedbackType,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  bug: { label: 'Bug', icon: Bug },
  feature: { label: 'Feature', icon: Sparkles },
  other: { label: 'Other', icon: HelpCircle },
};

const statusLabels: Record<
  FeedbackStatus,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  open: { label: 'Open', icon: Clock },
  in_progress: { label: 'In progress', icon: AlertCircle },
  resolved: { label: 'Resolved', icon: CheckCircle2 },
  closed: { label: 'Closed', icon: XCircle },
};

function displayPersonName(
  person?: {
    first_name?: string | null;
    last_name?: string | null;
    username?: string | null;
    email?: string;
  } | null,
  fallback = 'Unknown',
) {
  if (!person) return fallback;
  return (
    [person.first_name, person.last_name].filter(Boolean).join(' ').trim() ||
    person.username ||
    person.email ||
    fallback
  );
}

export default function FeedbackPage() {
  const { user } = useUser();
  const { supabase } = useSupabase();
  const { toast } = useToast();

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [userFeedback, setUserFeedback] = useState<Feedback[]>([]);
  const [allFeedback, setAllFeedback] = useState<Feedback[]>([]);
  const [isLoadingFeedback, setIsLoadingFeedback] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<FeedbackStatus | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<FeedbackType | 'all'>('all');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [isDeletingFeedback, setIsDeletingFeedback] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  const [messageToUserId, setMessageToUserId] = useState('');
  const [messageToUserSubject, setMessageToUserSubject] = useState('');
  const [messageToUserMessage, setMessageToUserMessage] = useState('');
  const [isSendingMessage, setIsSendingMessage] = useState(false);
  const [isNewMessageDialogOpen, setIsNewMessageDialogOpen] = useState(false);
  const [usersList, setUsersList] = useState<
    Array<{
      id: string;
      email: string;
      first_name?: string | null;
      last_name?: string | null;
      username?: string | null;
    }>
  >([]);

  const { data: userProfileRaw } = useDoc<UserProfile>('users', user?.id);
  const userProfile = useMemo(() => {
    if (!userProfileRaw) return null;
    return {
      ...userProfileRaw,
      role:
        (userProfileRaw as { role?: string }).role ||
        userProfileRaw.role ||
        'crew',
    } as UserProfile;
  }, [userProfileRaw]);

  const isAdmin = userProfile?.role === 'admin';

  const form = useForm<FeedbackFormValues>({
    resolver: zodResolver(feedbackSchema),
    defaultValues: {
      type: 'bug',
      subject: '',
      message: '',
    },
  });

  const refreshFeedback = async (asAdmin = isAdmin) => {
    if (!user?.id) return;
    if (asAdmin) {
      const feedback = await getAllFeedback(supabase);
      setAllFeedback(feedback);
    } else {
      const feedback = await getUserFeedback(supabase, user.id);
      setUserFeedback(feedback);
    }
  };

  useEffect(() => {
    if (!user?.id || userProfile == null) return;

    const fetchFeedback = async () => {
      setIsLoadingFeedback(true);
      try {
        if (isAdmin) {
          const feedback = await getAllFeedback(supabase);
          setAllFeedback(feedback);
        } else {
          const feedback = await getUserFeedback(supabase, user.id);
          setUserFeedback(feedback);
        }
      } catch (error) {
        console.error('[FEEDBACK] Error fetching feedback:', error);
        toast({
          title: 'Error',
          description: 'Failed to load feedback. Please try again.',
          variant: 'destructive',
        });
      } finally {
        setIsLoadingFeedback(false);
      }
    };

    void fetchFeedback();
  }, [user?.id, userProfile, supabase, isAdmin, toast]);

  useEffect(() => {
    if (!isAdmin || !supabase) return;
    const fetchUsers = async () => {
      try {
        const { data, error } = await supabase
          .from('users')
          .select('id, email, first_name, last_name, username')
          .order('email', { ascending: true });
        if (error) throw error;
        setUsersList(data || []);
      } catch (err) {
        console.error('[FEEDBACK] Error fetching users:', err);
      }
    };
    void fetchUsers();
  }, [isAdmin, supabase]);

  const statusCounts = useMemo(() => {
    if (!isAdmin) return { all: 0, open: 0, in_progress: 0, resolved: 0, closed: 0 };
    const list =
      typeFilter === 'all'
        ? allFeedback
        : allFeedback.filter((f) => f.type === typeFilter);
    return {
      all: list.length,
      open: list.filter((f) => f.status === 'open').length,
      in_progress: list.filter((f) => f.status === 'in_progress').length,
      resolved: list.filter((f) => f.status === 'resolved').length,
      closed: list.filter((f) => f.status === 'closed').length,
    };
  }, [isAdmin, allFeedback, typeFilter]);

  const typeCounts = useMemo(() => {
    if (!isAdmin) return { all: 0, bug: 0, feature: 0, other: 0 };
    const list =
      statusFilter === 'all'
        ? allFeedback
        : allFeedback.filter((f) => f.status === statusFilter);
    return {
      all: list.length,
      bug: list.filter((f) => f.type === 'bug').length,
      feature: list.filter((f) => f.type === 'feature').length,
      other: list.filter((f) => f.type === 'other').length,
    };
  }, [isAdmin, allFeedback, statusFilter]);

  const displayFeedback = useMemo(() => {
    if (!isAdmin) return userFeedback;
    let list = allFeedback;
    if (statusFilter !== 'all') list = list.filter((f) => f.status === statusFilter);
    if (typeFilter !== 'all') list = list.filter((f) => f.type === typeFilter);
    return list;
  }, [isAdmin, allFeedback, userFeedback, statusFilter, typeFilter]);

  const selectedFeedback =
    displayFeedback.find((f) => f.id === selectedId) ||
    [...allFeedback, ...userFeedback].find((f) => f.id === selectedId) ||
    null;

  useEffect(() => {
    if (displayFeedback.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !displayFeedback.some((f) => f.id === selectedId)) {
      setSelectedId(displayFeedback[0].id);
    }
  }, [displayFeedback, selectedId]);

  // Mark unread admin replies as read when a user opens the thread
  useEffect(() => {
    if (!selectedFeedback || isAdmin || !user?.id) return;
    if (!selectedFeedback.adminResponse || selectedFeedback.adminResponseReadAt) {
      return;
    }
    const id = selectedFeedback.id;
    void (async () => {
      try {
        await markFeedbackResponseAsRead(supabase, id);
        setUserFeedback((prev) =>
          prev.map((f) =>
            f.id === id
              ? { ...f, adminResponseReadAt: new Date().toISOString() }
              : f,
          ),
        );
      } catch (err) {
        console.warn('[FEEDBACK] mark as read failed', err);
      }
    })();
  }, [selectedFeedback, isAdmin, user?.id, supabase]);

  const sendMessageToUser = async () => {
    if (!user?.id || !messageToUserId?.trim()) {
      toast({
        title: 'Select a user',
        description: 'Please select a user to send the message to.',
        variant: 'destructive',
      });
      return;
    }
    if (!messageToUserSubject.trim() || messageToUserSubject.length < 3) {
      toast({
        title: 'Subject required',
        description: 'Subject must be at least 3 characters.',
        variant: 'destructive',
      });
      return;
    }
    if (!messageToUserMessage.trim() || messageToUserMessage.length < 10) {
      toast({
        title: 'Message required',
        description: 'Message must be at least 10 characters.',
        variant: 'destructive',
      });
      return;
    }
    setIsSendingMessage(true);
    try {
      const created = await createFeedback(supabase, {
        userId: user.id,
        type: 'other',
        subject: messageToUserSubject.trim(),
        message: messageToUserMessage.trim(),
        recipientId: messageToUserId.trim(),
      });
      toast({
        title: 'Message sent',
        description: 'Opened as a chat thread with the user.',
      });
      setMessageToUserId('');
      setMessageToUserSubject('');
      setMessageToUserMessage('');
      setIsNewMessageDialogOpen(false);
      await refreshFeedback();
      setSelectedId(created.id);
    } catch (error) {
      console.error('[FEEDBACK] Error sending message:', error);
      toast({
        title: 'Error',
        description: 'Failed to send message. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsSendingMessage(false);
    }
  };

  const onSubmit = async (values: FeedbackFormValues) => {
    if (!user?.id) {
      toast({
        title: 'Error',
        description: 'You must be logged in to submit feedback.',
        variant: 'destructive',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await createFeedback(supabase, {
        userId: user.id,
        type: values.type,
        subject: values.subject,
        message: values.message,
      });

      toast({
        title: 'Feedback submitted',
        description: 'You can continue the conversation in Messages.',
      });

      form.reset();
      await refreshFeedback();
      setSelectedId(created.id);
      track('support_ticket_submitted', { type: values.type });
    } catch (error) {
      console.error('[FEEDBACK] Error submitting feedback:', error);
      toast({
        title: 'Error',
        description: 'Failed to submit feedback. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStatusChange = async (status: FeedbackStatus) => {
    if (!selectedFeedback || !user?.id || !isAdmin) return;
    setIsUpdatingStatus(true);
    try {
      await updateFeedback(supabase, selectedFeedback.id, {
        status,
        respondedBy: user.id,
      });
      await refreshFeedback();
      toast({ title: 'Status updated' });
    } catch (error) {
      console.error('[FEEDBACK] Error updating status:', error);
      toast({
        title: 'Error',
        description: 'Failed to update status.',
        variant: 'destructive',
      });
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleDeleteFeedback = async () => {
    if (!deleteConfirmId) return;
    setIsDeletingFeedback(true);
    try {
      await deleteFeedback(supabase, deleteConfirmId);
      toast({
        title: 'Feedback deleted',
        description: 'The thread has been removed.',
      });
      if (selectedId === deleteConfirmId) setSelectedId(null);
      setDeleteConfirmId(null);
      await refreshFeedback();
    } catch (error) {
      console.error('[FEEDBACK] Error deleting:', error);
      toast({
        title: 'Error',
        description: 'Failed to delete feedback. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsDeletingFeedback(false);
    }
  };

  const filterChip = (
    active: boolean,
    onClick: () => void,
    label: string,
    count: number,
    Icon: React.ComponentType<{ className?: string }>,
  ) => (
    <button
      key={label}
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-xs transition-colors',
        active
          ? 'bg-background text-foreground shadow-sm'
          : 'text-muted-foreground hover:text-foreground',
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      {label}
      <span
        className={cn(
          'rounded px-1 font-mono text-[10px] tabular-nums',
          active ? 'bg-muted text-muted-foreground' : 'text-muted-foreground/70',
        )}
      >
        {count}
      </span>
    </button>
  );

  const renderThreadList = () => {
    if (isLoadingFeedback) {
      return (
        <div className="space-y-2 p-2">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-16 w-full rounded-md" />
          ))}
        </div>
      );
    }

    if (displayFeedback.length === 0) {
      return (
        <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
          <MessageSquare className="h-5 w-5 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">
            {isAdmin ? 'No threads match these filters.' : 'No conversations yet.'}
          </p>
        </div>
      );
    }

    return (
      <div className="divide-y divide-border overflow-y-auto">
        {displayFeedback.map((feedback) => {
          const TypeIcon = feedbackTypeLabels[feedback.type].icon;
          const active = feedback.id === selectedId;
          const unread =
            !isAdmin &&
            Boolean(feedback.adminResponse) &&
            !feedback.adminResponseReadAt;
          const isAdminDm = Boolean(feedback.recipientId);
          const peer = isAdmin
            ? isAdminDm
              ? displayPersonName(feedback.recipient, 'User')
              : displayPersonName(feedback.submitter, 'User')
            : isAdminDm
              ? 'SeaJourney'
              : 'Your feedback';

          return (
            <button
              key={feedback.id}
              type="button"
              onClick={() => {
                if (selectedId !== feedback.id) track('conversation_opened');
                setSelectedId(feedback.id);
              }}
              className={cn(
                'flex w-full flex-col gap-1 px-3 py-3 text-left transition-colors',
                active ? 'bg-muted/70' : 'hover:bg-muted/40',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex items-center gap-1.5">
                  <TypeIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate text-sm font-medium text-foreground">
                    {feedback.subject}
                  </span>
                  {unread ? (
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                  ) : null}
                </div>
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  {format(new Date(feedback.createdAt), 'd MMM')}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span className="truncate">{peer}</span>
                {!isAdminDm ? (
                  <>
                    <span className="text-border">·</span>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1',
                        feedback.status === 'open' && 'text-amber-700 dark:text-amber-400',
                        feedback.status === 'in_progress' && 'text-sky-700 dark:text-sky-400',
                        feedback.status === 'resolved' && 'text-emerald-700 dark:text-emerald-400',
                      )}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          feedback.status === 'resolved' && 'bg-emerald-500',
                          feedback.status === 'open' && 'bg-amber-500',
                          feedback.status === 'in_progress' && 'bg-sky-500',
                          feedback.status === 'closed' && 'bg-muted-foreground',
                        )}
                      />
                      {statusLabels[feedback.status].label}
                    </span>
                  </>
                ) : (
                  <Badge variant="secondary" className="h-4 px-1.5 text-[9px]">
                    DM
                  </Badge>
                )}
              </div>
              <p className="line-clamp-1 text-[11px] text-muted-foreground">
                {feedback.adminResponse || feedback.message}
              </p>
            </button>
          );
        })}
      </div>
    );
  };

  const renderChatPane = () => {
    if (!user?.id) return null;

    if (!selectedFeedback) {
      return (
        <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-2 rounded-md border border-border bg-background px-6 text-center">
          <MessageSquare className="h-5 w-5 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            Select a thread to view the conversation.
          </p>
        </div>
      );
    }

    const isAdminDm = Boolean(selectedFeedback.recipientId);
    const peerLabel = isAdmin
      ? isAdminDm
        ? displayPersonName(selectedFeedback.recipient, 'User')
        : displayPersonName(selectedFeedback.submitter, 'User')
      : 'SeaJourney';

    return (
      <div className="flex h-full min-h-[420px] flex-col gap-3">
        <div className="overflow-hidden rounded-md border border-border bg-background">
          <div className="flex flex-col gap-3 border-b border-border bg-muted/40 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-sm font-medium text-foreground">
                  {selectedFeedback.subject}
                </h2>
                {!isAdminDm ? (
                  <Badge
                    variant={
                      selectedFeedback.type === 'bug' ? 'destructive' : 'outline'
                    }
                    className="text-[10px]"
                  >
                    {feedbackTypeLabels[selectedFeedback.type].label}
                  </Badge>
                ) : (
                  <Badge variant="secondary" className="text-[10px]">
                    Direct message
                  </Badge>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                {isAdmin
                  ? isAdminDm
                    ? `To ${peerLabel}`
                    : `From ${peerLabel}`
                  : isAdminDm
                    ? 'Message from SeaJourney'
                    : `Opened ${format(new Date(selectedFeedback.createdAt), 'd MMM yyyy · HH:mm')}`}
              </p>
            </div>

            {isAdmin ? (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {!isAdminDm ? (
                  <Select
                    value={selectedFeedback.status}
                    onValueChange={(v) =>
                      void handleStatusChange(v as FeedbackStatus)
                    }
                    disabled={isUpdatingStatus}
                  >
                    <SelectTrigger className="h-8 w-[140px] rounded-md border-border text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="open">Open</SelectItem>
                      <SelectItem value="in_progress">In progress</SelectItem>
                      <SelectItem value="resolved">Resolved</SelectItem>
                      <SelectItem value="closed">Closed</SelectItem>
                    </SelectContent>
                  </Select>
                ) : null}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-md border-border text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setDeleteConfirmId(selectedFeedback.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ) : null}
          </div>
        </div>

        <FeedbackThreadChat
          key={selectedFeedback.id}
          feedbackId={selectedFeedback.id}
          currentUserId={user.id}
          senderRole={isAdmin ? 'admin' : 'user'}
          selfLabel="You"
          peerLabel={peerLabel}
          canSend={selectedFeedback.status !== 'closed'}
          className="min-h-[360px] flex-1"
          emptyHint="Conversation will appear here once messages sync."
        />
      </div>
    );
  };

  const inboxLayout = (
    <div className="grid min-h-[520px] gap-3 lg:grid-cols-[minmax(260px,320px)_1fr]">
      <div className="flex max-h-[70vh] flex-col overflow-hidden rounded-md border border-border bg-background lg:max-h-[calc(100vh-220px)]">
        <div className="border-b border-border bg-muted/40 px-3 py-2.5">
          <p className="text-xs font-medium text-foreground">
            {isAdmin ? 'Threads' : 'My conversations'}
          </p>
          <p className="text-[11px] text-muted-foreground">
            <span className="font-mono tabular-nums">{displayFeedback.length}</span>{' '}
            {displayFeedback.length === 1 ? 'thread' : 'threads'}
          </p>
        </div>
        {renderThreadList()}
      </div>
      <div className="min-h-0">{renderChatPane()}</div>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <MessageSquare className="h-3.5 w-3.5" />
            <span>{isAdmin ? 'Platform' : 'Dashboard'}</span>
            <span className="text-border">/</span>
            <span className="text-foreground">Feedback</span>
          </div>
          <h1 className="text-xl font-medium tracking-tight text-foreground">
            Feedback
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {isAdmin
              ? 'Realtime chat with users — reply in-thread like the mobile Messages feed.'
              : 'Report problems, suggest ideas, and chat with the SeaJourney team.'}
          </p>
        </div>
        {isAdmin ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <div className="hidden items-center gap-3 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground sm:flex">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                <span className="font-mono tabular-nums text-foreground">
                  {statusCounts.open}
                </span>
                open
              </span>
              <span className="h-3 w-px bg-border" />
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                <span className="font-mono tabular-nums text-foreground">
                  {statusCounts.in_progress}
                </span>
                in progress
              </span>
            </div>
            <Button
              onClick={() => setIsNewMessageDialogOpen(true)}
              className="h-8 shrink-0 rounded-md text-xs"
            >
              <Send className="mr-1.5 h-3.5 w-3.5" />
              New message
            </Button>
          </div>
        ) : null}
      </div>

      {isAdmin ? (
        <div className="flex flex-col gap-4">
          <div className="overflow-hidden rounded-md border border-border bg-background">
            <div className="border-b border-border bg-muted/40 px-4 py-2.5">
              <p className="text-xs font-medium text-foreground">Filters</p>
            </div>
            <div className="space-y-3 px-4 py-3 sm:px-5">
              <div className="space-y-1.5">
                <p className="text-[11px] text-muted-foreground">Status</p>
                <div className="flex flex-wrap items-center gap-1 rounded-md border border-border bg-muted/40 p-0.5">
                  {(
                    [
                      ['all', 'All', statusCounts.all, MessageSquare],
                      ['open', 'Open', statusCounts.open, Clock],
                      [
                        'in_progress',
                        'In progress',
                        statusCounts.in_progress,
                        AlertCircle,
                      ],
                      ['resolved', 'Resolved', statusCounts.resolved, CheckCircle2],
                      ['closed', 'Closed', statusCounts.closed, XCircle],
                    ] as const
                  ).map(([value, label, count, Icon]) =>
                    filterChip(
                      statusFilter === value,
                      () => setStatusFilter(value),
                      label,
                      count,
                      Icon,
                    ),
                  )}
                </div>
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] text-muted-foreground">Type</p>
                <div className="flex flex-wrap items-center gap-1 rounded-md border border-border bg-muted/40 p-0.5">
                  {(
                    [
                      ['all', 'All types', typeCounts.all, MessageSquare],
                      ['bug', 'Bug', typeCounts.bug, Bug],
                      ['feature', 'Feature', typeCounts.feature, Sparkles],
                      ['other', 'Other', typeCounts.other, HelpCircle],
                    ] as const
                  ).map(([value, label, count, Icon]) =>
                    filterChip(
                      typeFilter === value,
                      () => setTypeFilter(value),
                      label,
                      count,
                      Icon,
                    ),
                  )}
                </div>
              </div>
            </div>
          </div>

          {inboxLayout}
        </div>
      ) : (
        <Tabs defaultValue="messages" className="w-full space-y-4">
          <div className="flex w-fit flex-wrap items-center gap-1 rounded-md border border-border bg-muted/40 p-0.5">
            <TabsList className="h-auto bg-transparent p-0">
              <TabsTrigger
                value="messages"
                className="h-7 rounded-[5px] px-2.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-sm"
              >
                <MessageSquare className="mr-1.5 h-3.5 w-3.5" />
                Messages
                <span className="ml-1.5 rounded px-1 font-mono text-[10px] tabular-nums text-muted-foreground">
                  {userFeedback.length}
                </span>
              </TabsTrigger>
              <TabsTrigger
                value="submit"
                className="h-7 rounded-[5px] px-2.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-sm"
              >
                <Send className="mr-1.5 h-3.5 w-3.5" />
                New feedback
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="messages" className="mt-0">
            {inboxLayout}
          </TabsContent>

          <TabsContent value="submit" className="mt-0">
            <div className="overflow-hidden rounded-md border border-border bg-background">
              <div className="border-b border-border bg-muted/40 px-4 py-2.5">
                <h2 className="text-xs font-medium text-foreground">
                  Start a conversation
                </h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Opens a chat thread the team can reply to in realtime.
                </p>
              </div>
              <div className="px-4 py-4 sm:px-5 sm:py-5">
                <Form {...form}>
                  <form
                    onSubmit={form.handleSubmit(onSubmit)}
                    className="space-y-5"
                  >
                    <FormField
                      control={form.control}
                      name="type"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">Type</FormLabel>
                          <Select
                            onValueChange={field.onChange}
                            defaultValue={field.value}
                          >
                            <FormControl>
                              <SelectTrigger className="h-9 rounded-md border-border text-sm">
                                <SelectValue placeholder="Select feedback type" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="bug">
                                <div className="flex items-center gap-2">
                                  <Bug className="h-4 w-4" />
                                  Bug report
                                </div>
                              </SelectItem>
                              <SelectItem value="feature">
                                <div className="flex items-center gap-2">
                                  <Sparkles className="h-4 w-4" />
                                  Feature request
                                </div>
                              </SelectItem>
                              <SelectItem value="other">
                                <div className="flex items-center gap-2">
                                  <HelpCircle className="h-4 w-4" />
                                  Other
                                </div>
                              </SelectItem>
                            </SelectContent>
                          </Select>
                          <FormDescription className="text-[11px]">
                            What kind of feedback is this?
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="subject"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">Subject</FormLabel>
                          <FormControl>
                            <Input
                              placeholder="Brief summary"
                              className="h-9 rounded-md border-border text-sm"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="message"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">First message</FormLabel>
                          <FormControl>
                            <Textarea
                              placeholder="Describe the problem or idea…"
                              className="min-h-[140px] rounded-md border-border text-sm"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <Button
                      type="submit"
                      disabled={isSubmitting}
                      className="h-8 rounded-md text-xs"
                    >
                      {isSubmitting && (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      )}
                      Start chat
                    </Button>
                  </form>
                </Form>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      )}

      {isAdmin ? (
        <Dialog
          open={isNewMessageDialogOpen}
          onOpenChange={setIsNewMessageDialogOpen}
        >
          <DialogContent className="max-w-md rounded-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base font-medium">
                <Send className="h-4 w-4" />
                New message to user
              </DialogTitle>
              <DialogDescription>
                Starts a realtime chat thread the user can reply to.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 pt-1">
              <div className="space-y-1.5">
                <label className="text-xs font-medium">Recipient</label>
                <Select value={messageToUserId} onValueChange={setMessageToUserId}>
                  <SelectTrigger className="h-9 w-full rounded-md border-border text-sm">
                    <SelectValue placeholder="Select a user" />
                  </SelectTrigger>
                  <SelectContent>
                    {usersList.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {displayPersonName(u)}
                        {u.email ? ` (${u.email})` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium">Subject</label>
                <Input
                  placeholder="Message subject"
                  value={messageToUserSubject}
                  onChange={(e) => setMessageToUserSubject(e.target.value)}
                  maxLength={200}
                  className="h-9 rounded-md border-border text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium">First message</label>
                <Textarea
                  placeholder="Write your message…"
                  className="min-h-[120px] rounded-md border-border text-sm"
                  value={messageToUserMessage}
                  onChange={(e) => setMessageToUserMessage(e.target.value)}
                  maxLength={5000}
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <Button
                  variant="outline"
                  className="h-8 rounded-md text-xs"
                  onClick={() => setIsNewMessageDialogOpen(false)}
                  disabled={isSendingMessage}
                >
                  Cancel
                </Button>
                <Button
                  className="h-8 rounded-md text-xs"
                  onClick={() => void sendMessageToUser()}
                  disabled={isSendingMessage}
                >
                  {isSendingMessage && (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  )}
                  Start chat
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}

      <AlertDialog
        open={!!deleteConfirmId}
        onOpenChange={(open) => !open && setDeleteConfirmId(null)}
      >
        <AlertDialogContent className="rounded-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete thread?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the feedback thread and its chat messages.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="h-8 rounded-md text-xs"
              disabled={isDeletingFeedback}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="h-8 rounded-md text-xs"
              onClick={() => void handleDeleteFeedback()}
              disabled={isDeletingFeedback}
            >
              {isDeletingFeedback && (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              )}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
