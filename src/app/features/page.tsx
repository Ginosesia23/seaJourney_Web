'use client';

import Link from 'next/link';
import {
  Anchor,
  ArrowRight,
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Calendar,
  ClipboardCheck,
  Clock,
  Database,
  FileSignature,
  FileText,
  Layers,
  LayoutGrid,
  Link2,
  MapPin,
  Navigation,
  Radar,
  Route,
  ScanSearch,
  Shield,
  ShieldCheck,
  Ship,
  Smartphone,
  Sparkles,
  Users,
  Watch as WatchIcon,
  Waves,
  Zap,
} from 'lucide-react';
import { FeatureDirectory, type Feature } from '@/components/wk/feature-directory';

const SEA_SERVICE_FEATURES: Feature[] = [
  {
    Icon: Calendar,
    title: 'Daily calendar',
    description: 'Log days underway, at anchor, moored, in the yard or on leave.',
    color: '#0ea5e9',
  },
  {
    Icon: Waves,
    title: 'MCA sea time totals',
    description: 'See automatic totals for days underway and at anchor.',
    color: '#3b82f6',
  },
  {
    Icon: Smartphone,
    title: 'Offline logging',
    description: 'Record days offline on mobile and sync them with your web account.',
    color: '#8b5cf6',
  },
  {
    Icon: Ship,
    title: 'Vessel history',
    description: 'Keep a timeline of your assignments across vessels.',
    color: '#14b8a6',
  },
  {
    Icon: Clock,
    title: 'Date range summaries',
    description: 'Calculate sea time for a season, contract or application.',
    color: '#06b6d4',
  },
  {
    Icon: LayoutGrid,
    title: 'Crew year calendar',
    description: 'Compare the vessel log with each crew member’s activity and leave.',
    color: '#6366f1',
    tier: 'Vessel',
  },
];

const DOCUMENTS_FEATURES: Feature[] = [
  {
    Icon: FileSignature,
    title: 'Digital testimonials',
    description:
      'Request a captain’s or officer’s signature and keep the verified record with your sea time.',
    color: '#0ea5e9',
  },
  {
    Icon: ScanSearch,
    title: 'AI document scanner',
    description:
      'Upload a PDF or image, fill it from your records and review the fields before saving.',
    color: '#8b5cf6',
    tier: 'Beta',
  },
  {
    Icon: FileText,
    title: 'MCA forms',
    description: 'Pre-fill Watch Rating (MSF 4371) and OOW (MSF 4370) forms from your records.',
    color: '#16a34a',
  },
  {
    Icon: Award,
    title: 'Certificates & renewals',
    description: 'Track certificate expiry dates and upcoming renewals.',
    color: '#f59e0b',
  },
  {
    Icon: ClipboardCheck,
    title: 'Application checklist',
    description: 'Check what’s missing for your next ticket and download your evidence.',
    color: '#3b82f6',
  },
  {
    Icon: Layers,
    title: 'Vessel documents',
    description:
      'Create documents from templates, share them with crew and archive them with verification codes.',
    color: '#6366f1',
    tier: 'SeaJourney Standard',
  },
];

const AIS_FEATURES: Feature[] = [
  {
    Icon: Database,
    title: 'AIS history import',
    description: 'Import past vessel activity, port calls and passages.',
    color: '#0ea5e9',
    tier: 'SeaJourney Plus',
  },
  {
    Icon: Radar,
    title: 'Live AIS tracking',
    description: 'Follow vessel movements on the map and check daily activity.',
    color: '#8b5cf6',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: Route,
    title: 'Passage map',
    description: 'Replay past routes and compare voyages between ports.',
    color: '#06b6d4',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: BookOpen,
    title: 'Passage logbook',
    description: 'Log ports, times, distance and weather by hand or start from an AIS track.',
    color: '#14b8a6',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: Zap,
    title: 'Review AIS suggestions',
    description: 'Compare suggested days with your logs and import only the changes you approve.',
    color: '#0d9488',
    tier: 'SeaJourney Plus',
  },
  {
    Icon: MapPin,
    title: 'Mobile vessel position',
    description: 'Check your vessel’s position, speed and nearby ports on your phone.',
    color: '#3b82f6',
    tier: 'SeaJourney Standard',
  },
];

const OPERATIONS_FEATURES: Feature[] = [
  {
    Icon: Navigation,
    title: 'Bridge watch log',
    description: 'Record watches and review the full bridge history in date order.',
    color: '#06b6d4',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: WatchIcon,
    title: 'Watch schedules',
    description: 'Publish rotas, assign officers and update shifts when plans change.',
    color: '#f59e0b',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: Users,
    title: 'Crew leave',
    description: 'Request time off, check for clashes and manage captain approvals.',
    color: '#14b8a6',
    tier: 'Vessel',
  },
  {
    Icon: Anchor,
    title: 'Onboard crew tracker',
    description: 'Check who’s on board, who’s ashore and where each person is in their rotation.',
    color: '#0ea5e9',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: Bell,
    title: 'Visa tracker',
    description: 'Track travel windows and visa reminders across countries.',
    color: '#ef4444',
  },
  {
    Icon: Link2,
    title: 'Team accounts',
    description: 'Manage access for captains, officers, engineers and vessel managers.',
    color: '#6366f1',
    tier: 'SeaJourney Plus',
  },
];

const VERIFY_FEATURES: Feature[] = [
  {
    Icon: ShieldCheck,
    title: 'Public verification',
    description: 'Anyone with a code can verify a testimonial or document without signing in.',
    color: '#16a34a',
  },
  {
    Icon: Shield,
    title: 'Linked records',
    description: 'Trace signed documents back to the sea service records they cover.',
    color: '#0ea5e9',
  },
  {
    Icon: BarChart3,
    title: 'Exports & reports',
    description: 'Download sea time, daily logs and passage data as CSV, Excel or PDF files.',
    color: '#f59e0b',
    tier: 'Premium+',
  },
  {
    Icon: Sparkles,
    title: 'Career progress',
    description: 'Review milestones, certificates and progress toward your next qualification.',
    color: '#8b5cf6',
  },
];

const categories = [
  { id: 'sea-service', title: 'Sea service', features: SEA_SERVICE_FEATURES },
  { id: 'documents', title: 'Documents & certificates', features: DOCUMENTS_FEATURES },
  { id: 'ais', title: 'AIS & passages', features: AIS_FEATURES },
  { id: 'operations', title: 'Crew operations', features: OPERATIONS_FEATURES },
  { id: 'verify', title: 'Verification & exports', features: VERIFY_FEATURES },
];

export default function FeaturesPage() {
  return (
    <FeatureDirectory categories={categories}>
      <div className="mt-14 flex flex-wrap items-center justify-center gap-3 border-t border-[color:var(--wk-line)] pt-10">
        <Link href="/signup" className="wk-btn wk-btn-primary">
          Start free <ArrowRight className="h-4 w-4" />
        </Link>
        <Link href="/for-vessels" className="wk-btn wk-btn-ghost">
          For vessels
        </Link>
        <Link href="/offers" className="wk-btn wk-btn-ghost">
          See plans
        </Link>
      </div>
    </FeatureDirectory>
  );
}
