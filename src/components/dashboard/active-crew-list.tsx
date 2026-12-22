'use client';

import { ChevronRight, Loader2, User as UserIcon } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import type { UserProfile, VesselAssignment } from '@/lib/types';

export type ActiveCrewListMember = {
  profile: UserProfile;
  assignment: VesselAssignment;
};

type Props = {
  members: ActiveCrewListMember[];
  loading: boolean;
  seatsKnown: boolean;
  joinApprovedIds: Set<string>;
  approvingId: string | null;
  togglingOnboardIds: Set<string>;
  emptyLabel: string;
  onApprove: (userId: string) => void;
  onOpen: (member: ActiveCrewListMember) => void;
  onToggleOnboard: (member: ActiveCrewListMember) => void;
};

function displayName(profile: UserProfile): string {
  const fullName = `${profile.firstName || ''} ${profile.lastName || ''}`.trim();
  return fullName || profile.username || 'Crew member';
}

function initials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function ActiveCrewList({
  members,
  loading,
  seatsKnown,
  joinApprovedIds,
  approvingId,
  togglingOnboardIds,
  emptyLabel,
  onApprove,
  onOpen,
  onToggleOnboard,
}: Props) {
  const pending = members.filter((member) => !joinApprovedIds.has(member.profile.id));
  const approved = members.filter((member) => joinApprovedIds.has(member.profile.id));

  if (loading || !seatsKnown) {
    return (
      <div className="flex h-36 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading crew…
      </div>
    );
  }

  if (members.length === 0) {
    return (
      <div className="flex h-28 items-center justify-center px-4 text-center text-sm text-muted-foreground">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className="divide-y divide-border">
      {pending.length > 0 ? (
        <section>
          <div className="bg-amber-500/10 px-4 py-2.5">
            <p className="text-sm font-medium text-foreground">Waiting for approval</p>
            <p className="text-xs text-muted-foreground">
              These crew members asked to join. Approve them before you can open their profile.
            </p>
          </div>
          <ul>
            {pending.map((member) => {
              const name = displayName(member.profile);
              const position = member.assignment.position || member.profile.position || null;
              return (
                <li
                  key={member.assignment.id || member.profile.id}
                  className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar className="h-9 w-9 shrink-0">
                      <AvatarFallback className="bg-muted text-xs text-muted-foreground">
                        {initials(name) || <UserIcon className="h-4 w-4" />}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {position || 'Position not set'}
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    className="rounded-lg sm:shrink-0"
                    disabled={approvingId === member.profile.id}
                    onClick={() => onApprove(member.profile.id)}
                  >
                    {approvingId === member.profile.id ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Approving…
                      </>
                    ) : (
                      'Approve'
                    )}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {approved.length > 0 ? (
        <section>
          {pending.length > 0 ? (
            <div className="bg-muted/40 px-4 py-2.5">
              <p className="text-sm font-medium text-foreground">On the crew</p>
            </div>
          ) : null}
          <ul>
            {approved.map((member) => {
              const name = displayName(member.profile);
              const position = member.assignment.position || member.profile.position || null;
              const onboard = member.assignment.onboard === true;
              const toggling = togglingOnboardIds.has(member.assignment.id);
              return (
                <li key={member.assignment.id || member.profile.id}>
                  <div className="flex items-center gap-3 px-4 py-3 hover:bg-muted/40">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      onClick={() => onOpen(member)}
                    >
                      <Avatar className="h-9 w-9 shrink-0">
                        <AvatarImage src={member.profile.profilePicture ?? undefined} alt="" />
                        <AvatarFallback className="bg-muted text-xs text-muted-foreground">
                          {initials(name) || <UserIcon className="h-4 w-4" />}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-medium text-foreground">{name}</p>
                          {member.profile.role === 'captain' ? (
                            <Badge
                              variant="outline"
                              className="h-4 shrink-0 rounded px-1 text-[9px] font-medium"
                            >
                              Capt
                            </Badge>
                          ) : null}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {position || 'Position not set'}
                        </p>
                      </div>
                    </button>
                    <div
                      className="flex items-center gap-2"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {toggling ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                      ) : null}
                      <Switch
                        checked={onboard}
                        disabled={toggling}
                        onCheckedChange={() => onToggleOnboard(member)}
                        aria-label={onboard ? 'Mark off board' : 'Mark onboard'}
                      />
                      <span
                        className={cn(
                          'hidden w-8 text-xs sm:inline',
                          onboard ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground',
                        )}
                      >
                        {onboard ? 'On' : 'Off'}
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 w-8 rounded-md p-0 text-muted-foreground"
                      onClick={() => onOpen(member)}
                      aria-label={`Open ${name}`}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
