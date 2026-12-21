import { redirect } from 'next/navigation';

/** Legacy /memberships → homepage pricing section. */
export default function MembershipsRedirectPage() {
  redirect('/#membership');
}
