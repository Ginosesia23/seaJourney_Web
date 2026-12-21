// app/payment-success/payment-success-client.tsx
'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSupabase } from '@/supabase';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, CheckCircle, Sparkles } from 'lucide-react';
import LogoOnboarding from '@/components/logo-onboarding';
import Link from 'next/link';

export default function PaymentSuccessClient() {
  const [isVerifying, setIsVerifying] = useState(true);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const router = useRouter();
  const searchParams = useSearchParams();
  const { session, isUserLoading } = useSupabase();
  const sessionId = searchParams.get('session_id');
  const token = session?.access_token;
  const userId = session?.user.id;

  useEffect(() => {
    if (isUserLoading) return;
    setIsSuccess(false);
    setError(null);
    if (!sessionId || !token || !userId) {
      setIsVerifying(false);
      setError(
        !sessionId
          ? 'Missing checkout reference.'
          : 'Sign in with the account used for checkout, then reopen this page.',
      );
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = Date.now() + 30000;
    setIsVerifying(true);

    const verify = async () => {
      try {
        const res = await fetch('/api/stripe/verify-checkout-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ sessionId }),
          signal,
        });
        const result = await res.json();
        if (signal.aborted) return;
        if (res.ok && result.success && result.status === 'success') {
          setIsSuccess(true);
          setIsVerifying(false);
          void fetch('/api/users/ensure-vessel-active', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ userId }),
          }).catch(() => console.warn('Unable to check active vessel.'));
          timer = setTimeout(() => router.replace('/dashboard'), 1500);
          return;
        }
        if (!res.ok && res.status < 500 && res.status !== 429) {
          setError(result.error || 'Unable to verify this checkout.');
          setIsVerifying(false);
          return;
        }
      } catch {
        if (signal.aborted) return;
      }
      if (Date.now() >= deadline) {
        setError(
          'We couldn’t confirm activation yet. Refresh this page to check again. You don’t need to pay again.',
        );
        setIsVerifying(false);
        return;
      }
      timer = setTimeout(verify, 2500);
    };

    void verify();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [sessionId, token, userId, isUserLoading, router]);

  if (isVerifying) {
    return (
      <div className="dark animated-gradient-background flex min-h-screen flex-col items-center justify-center px-4">
        <div className="mb-8">
          <LogoOnboarding />
        </div>
        <Card className="w-full max-w-md border-primary/20 bg-black/20 backdrop-blur-sm">
          <CardContent className="pt-6">
            <div className="flex flex-col items-center justify-center space-y-4">
              <Loader2 className="h-12 w-12 animate-spin text-primary" />
              <p className="text-center text-muted-foreground">Finalising your subscription…</p>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error) {
    return (
      <div className="dark animated-gradient-background flex min-h-screen flex-col items-center justify-center px-4">
        <div className="mb-8">
          <LogoOnboarding />
        </div>
        <Card className="w-full max-w-md border-destructive/50 bg-black/20 backdrop-blur-sm">
          <CardHeader className="text-center">
            <CardTitle className="font-headline text-2xl text-destructive">
              {!userId ? 'Sign in required' : 'Check your subscription'}
            </CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button asChild variant="outline" className="w-full rounded-lg">
              <Link href={userId ? '/dashboard' : '/login'}>
                {userId ? 'Go to dashboard' : 'Sign in'}
              </Link>
            </Button>
            <Button onClick={() => window.location.reload()} className="w-full rounded-lg">
              Check again
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (isSuccess) {
    return (
      <div className="dark animated-gradient-background flex min-h-screen flex-col items-center justify-center px-4">
        <div className="mb-8">
          <LogoOnboarding />
        </div>
        <div className="relative w-full max-w-md p-1 border border-primary/20 rounded-xl bg-black/20 backdrop-blur-sm">
          <div className="absolute -top-px -left-px h-4 w-4 border-t-2 border-l-2 border-accent rounded-tl-xl" />
          <div className="absolute -top-px -right-px h-4 w-4 border-t-2 border-r-2 border-accent rounded-tr-xl" />
          <div className="absolute -bottom-px -left-px h-4 w-4 border-b-2 border-l-2 border-accent rounded-bl-xl" />
          <div className="absolute -bottom-px -right-px h-4 w-4 border-b-2 border-r-2 border-accent rounded-br-xl" />

          <Card className="w-full border-none bg-transparent text-card-foreground shadow-none rounded-xl">
            <CardHeader className="text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-500/20 mb-4">
                <CheckCircle className="h-6 w-6 text-green-500" />
              </div>
              <CardTitle className="font-headline text-2xl">Payment Successful!</CardTitle>
              <CardDescription>
                Your subscription has been activated. You now have full access to SeaJourney.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-center gap-2 text-primary">
                <Sparkles className="h-5 w-5" />
                <p className="font-semibold">Welcome to SeaJourney!</p>
              </div>
              <p className="text-sm text-center text-muted-foreground">
                Redirecting you to your dashboard in a moment...
              </p>
              <Button asChild className="w-full rounded-lg">
                <Link href="/dashboard">Go to Dashboard Now</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return null;
}
