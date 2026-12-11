import { redirect } from 'next/navigation';

/** Marketing / legacy URL — leave planner lives at crew-rotation. */
export default function LeavePlannerRedirectPage() {
  redirect('/dashboard/crew-rotation');
}
