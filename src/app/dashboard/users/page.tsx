import { redirect } from 'next/navigation';

/** Old user lookup now lives on the crew and vessel account pages. */
export default function AdminUserLookupRedirect() {
  redirect('/dashboard/crew-subscriptions');
}
