import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Ship } from 'lucide-react';
import { DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialogTitle,
  AlertDialogContent,
} from '@/components/ui/alert-dialog';
import {
  SeaDialogContent,
  SeaDialogBody,
  SeaDialogFooter,
} from '@/components/ui/sea-dialog';

type Props = {
  title: string;
  vessel?: string | null;
  icon: LucideIcon;
  destructive?: boolean;
  children: ReactNode;
};

export function CrewDialog({
  title,
  vessel,
  icon: Icon,
  destructive,
  children,
}: Props) {
  const Title = destructive ? AlertDialogTitle : DialogTitle;
  const header = (
    <header className="relative shrink-0 overflow-hidden bg-gradient-to-br from-[#071d39] via-[#0a3155] to-[#075569] px-5 py-5 pr-12 text-left sm:px-6 sm:pr-14">
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 right-0 h-full w-44 text-cyan-200/20"
        viewBox="0 0 180 120"
        fill="none"
        preserveAspectRatio="none"
      >
        {Array.from({ length: 10 }, (_, i) => (
          <path
            key={i}
            d="M0 130 C90 120 54 32 190 44"
            stroke="currentColor"
            transform={`translate(${i * 7} ${i * 5})`}
          />
        ))}
      </svg>
      <div className="relative flex items-center gap-3">
        <span className="rounded-xl bg-white/10 p-3 text-cyan-100 ring-1 ring-inset ring-white/15">
          <Icon className="size-6" aria-hidden />
        </span>
        <div className="min-w-0">
          <Title className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
            {title}
          </Title>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-cyan-100">
            <Ship className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{vessel || 'Manage crew'}</span>
          </p>
        </div>
      </div>
    </header>
  );
  const layout = 'flex max-h-[92dvh] w-[calc(100%-1.5rem)] flex-col';
  if (destructive) {
    return (
      <AlertDialogContent
        className={
          layout +
          ' gap-0 overflow-hidden rounded-2xl border-0 bg-background p-0'
        }
      >
        {header}
        {children}
      </AlertDialogContent>
    );
  }
  return (
    <SeaDialogContent size="lg" className={layout}>
      {header}
      {children}
    </SeaDialogContent>
  );
}

export function CrewDialogBody({ children }: { children: ReactNode }) {
  return (
    <SeaDialogBody className="sm:px-6 [&_input]:h-11 [&_input]:rounded-xl [&_input]:text-base sm:[&_input]:text-sm [&_button[aria-haspopup=dialog]]:h-11">
      {children}
    </SeaDialogBody>
  );
}

export function CrewDialogFooter({
  children,
  destructive,
}: {
  children: ReactNode;
  destructive?: boolean;
}) {
  return (
    <SeaDialogFooter
      className={`shrink-0 bg-background py-4 sm:px-6 [&>button]:h-11 [&>button]:rounded-xl [&>button]:px-5 [&>button]:mt-0 [@media(min-width:380px)]:flex-row [@media(min-width:380px)]:justify-end ${destructive ? '' : '[&>button:last-child]:bg-[#092c4c] [&>button:last-child]:text-white [&>button:last-child:hover]:bg-[#10436a] dark:[&>button:last-child]:bg-sky-200 dark:[&>button:last-child]:text-slate-950 dark:[&>button:last-child:hover]:bg-sky-100'}`}
    >
      {children}
    </SeaDialogFooter>
  );
}
