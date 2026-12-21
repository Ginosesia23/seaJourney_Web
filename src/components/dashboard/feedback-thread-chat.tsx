'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { format, isSameDay } from 'date-fns';
import { Loader2, Send } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useSupabase } from '@/supabase';
import {
  getFeedbackMessages,
  sendFeedbackMessage,
  type FeedbackMessage,
  type FeedbackMessageRole,
} from '@/supabase/database/queries';
import { track } from '@/lib/analytics';

type FeedbackThreadChatProps = {
  feedbackId: string;
  currentUserId: string;
  /** Role used when this viewer sends a message. */
  senderRole: FeedbackMessageRole;
  /** When false, hide composer (e.g. closed threads). */
  canSend?: boolean;
  className?: string;
  emptyHint?: string;
  selfLabel?: string;
  peerLabel?: string;
};

export function FeedbackThreadChat({
  feedbackId,
  currentUserId,
  senderRole,
  canSend = true,
  className,
  emptyHint = 'No messages yet.',
  selfLabel = 'You',
  peerLabel = 'SeaJourney',
}: FeedbackThreadChatProps) {
  const { supabase } = useSupabase();
  const { toast } = useToast();
  const [messages, setMessages] = useState<FeedbackMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const scrollToBottom = useCallback((smooth = true) => {
    const el = bottomRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'end' });
  }, []);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setIsLoading(true);
      try {
        const rows = await getFeedbackMessages(supabase, feedbackId);
        if (!cancelled) setMessages(rows);
      } catch (err) {
        console.error('[FEEDBACK CHAT] load failed', err);
        if (!cancelled) {
          toast({
            title: 'Could not load chat',
            description:
              err instanceof Error ? err.message : 'Please try again.',
            variant: 'destructive',
          });
          setMessages([]);
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [feedbackId, supabase, toast]);

  useEffect(() => {
    if (!isLoading) scrollToBottom(false);
  }, [isLoading, feedbackId, scrollToBottom]);

  useEffect(() => {
    scrollToBottom(true);
  }, [messages.length, scrollToBottom]);

  useEffect(() => {
    const channel = supabase
      .channel(`feedback-messages:${feedbackId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'feedback_messages',
          filter: `feedback_id=eq.${feedbackId}`,
        },
        (payload) => {
          const row = payload.new as {
            id: string;
            feedback_id: string;
            sender_id: string | null;
            sender_role: string;
            body: string;
            created_at: string;
          };
          setMessages((prev) => {
            if (prev.some((m) => m.id === row.id)) return prev;
            return [
              ...prev,
              {
                id: row.id,
                feedbackId: row.feedback_id,
                senderId: row.sender_id,
                senderRole: row.sender_role === 'admin' ? 'admin' : 'user',
                body: row.body,
                createdAt: row.created_at,
              },
            ];
          });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [feedbackId, supabase]);

  const handleSend = async () => {
    const body = draft.trim();
    if (!body || isSending || !canSend) return;

    setIsSending(true);
    try {
      const created = await sendFeedbackMessage(supabase, {
        feedbackId,
        senderId: currentUserId,
        senderRole,
        body,
      });
      setDraft('');
      setMessages((prev) =>
        prev.some((m) => m.id === created.id) ? prev : [...prev, created],
      );
      track('message_replied', { sender: senderRole });
    } catch (err) {
      console.error('[FEEDBACK CHAT] send failed', err);
      toast({
        title: 'Message not sent',
        description:
          err instanceof Error ? err.message : 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border bg-background',
        className,
      )}
    >
      <div
        ref={listRef}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-4 sm:px-4"
      >
        {isLoading ? (
          <div className="flex h-full min-h-[180px] items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading conversation…
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full min-h-[180px] items-center justify-center px-4 text-center text-sm text-muted-foreground">
            {emptyHint}
          </div>
        ) : (
          messages.map((msg, index) => {
            const mine = msg.senderRole === senderRole;
            const prev = index > 0 ? messages[index - 1] : null;
            const showDay =
              !prev ||
              !isSameDay(new Date(prev.createdAt), new Date(msg.createdAt));
            const label = mine ? selfLabel : peerLabel;

            return (
              <div key={msg.id} className="space-y-3">
                {showDay ? (
                  <div className="flex items-center justify-center py-1">
                    <span className="rounded-full bg-muted/70 px-2.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {format(new Date(msg.createdAt), 'EEE d MMM yyyy')}
                    </span>
                  </div>
                ) : null}
                <div
                  className={cn(
                    'flex',
                    mine ? 'justify-end' : 'justify-start',
                  )}
                >
                  <div
                    className={cn(
                      'max-w-[85%] rounded-2xl px-3.5 py-2.5 sm:max-w-[75%]',
                      mine
                        ? 'rounded-br-md bg-primary text-primary-foreground'
                        : 'rounded-bl-md border border-border bg-muted/50 text-foreground',
                    )}
                  >
                    <div className="mb-1 flex items-center gap-2">
                      <span
                        className={cn(
                          'text-[10px] font-medium uppercase tracking-wide',
                          mine
                            ? 'text-primary-foreground/80'
                            : 'text-muted-foreground',
                        )}
                      >
                        {label}
                      </span>
                      <span
                        className={cn(
                          'font-mono text-[10px]',
                          mine
                            ? 'text-primary-foreground/60'
                            : 'text-muted-foreground',
                        )}
                      >
                        {format(new Date(msg.createdAt), 'HH:mm')}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">
                      {msg.body}
                    </p>
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {canSend ? (
        <div className="border-t border-border bg-muted/30 p-3">
          <div className="flex items-end gap-2">
            <Textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={
                senderRole === 'admin'
                  ? 'Reply to this thread…'
                  : 'Write a reply…'
              }
              className="min-h-[44px] max-h-36 flex-1 resize-none rounded-md border-border bg-background text-sm"
              rows={2}
              maxLength={5000}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />
            <Button
              type="button"
              size="icon"
              className="h-10 w-10 shrink-0 rounded-md"
              disabled={isSending || !draft.trim()}
              onClick={() => void handleSend()}
              aria-label="Send message"
            >
              {isSending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </Button>
          </div>
          <p className="mt-1.5 text-[10px] text-muted-foreground">
            Enter to send · Shift+Enter for a new line
          </p>
        </div>
      ) : null}
    </div>
  );
}
