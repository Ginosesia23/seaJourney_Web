export type AdMobRange = '7d' | '30d' | '90d' | 'mtd' | 'last_month';

export type AdMobDailyRow = {
  reportDate: string;
  appId: string;
  appName: string | null;
  currencyCode: string;
  estimatedEarnings: number;
  estimatedEarningsMicros: number;
  impressions: number;
  clicks: number;
  adRequests: number;
  matchedRequests: number;
  matchRate: number | null;
  ecpm: number | null;
};

export type AdMobSyncStatus = {
  configured: boolean;
  configError: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
  lastSyncRows: number | null;
};

export type AdMobPeriodTotals = {
  label: string;
  start: string;
  end: string;
  estimatedEarnings: number;
  impressions: number;
  clicks: number;
  adRequests: number;
  daysWithData: number;
};

export type AdMobSummary = {
  configured: boolean;
  configError: string | null;
  currencyCode: string;
  range: AdMobRange;
  rangeStart: string;
  rangeEnd: string;
  estimatedEarnings: number;
  previousEstimatedEarnings: number;
  impressions: number;
  clicks: number;
  adRequests: number;
  matchedRequests: number;
  matchRate: number | null;
  ctr: number | null;
  ecpm: number | null;
  /** Average earnings per day in the selected range (days with any activity). */
  avgDailyEarnings: number | null;
  bestDay: { date: string; estimatedEarnings: number } | null;
  /** Calendar month-to-date (1st → yesterday). */
  monthToDate: AdMobPeriodTotals;
  /** Previous full calendar month. */
  lastMonth: AdMobPeriodTotals;
  sync: AdMobSyncStatus;
  byApp: Array<{
    appId: string;
    appName: string | null;
    estimatedEarnings: number;
    impressions: number;
    clicks: number;
    adRequests: number;
    ecpm: number | null;
    ctr: number | null;
  }>;
  /** Daily rows for the selected range (newest first). */
  daily: Array<{
    date: string;
    estimatedEarnings: number;
    impressions: number;
    clicks: number;
    adRequests: number;
    ecpm: number | null;
  }>;
};

export type AdMobTimeseries = {
  range: AdMobRange;
  currencyCode: string;
  points: Array<{
    date: string;
    estimatedEarnings: number;
    impressions: number;
    clicks: number;
    adRequests: number;
  }>;
};

export type AdMobSyncResult = {
  dryRun: boolean;
  startDate: string;
  endDate: string;
  rowsUpserted: number;
  currencyCode: string;
  sample?: AdMobDailyRow[];
};