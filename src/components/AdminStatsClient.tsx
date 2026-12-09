'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { BlogPost } from '@/types/blog';
import { ClientStorage } from '@/lib/client-storage';
import { useToast } from '@/context/ToastContext';
import { formatDateDDMMYYYY } from '@/lib/date-utils';
import {
  ShieldCheck,
  Plus,
  Eye,
  Heart,
  MessageSquare,
  Users,
  TrendingUp,
  TrendingDown,
  BarChart3,
  Calendar,
  Lock,
  LogOut,
  ArrowUpRight,
  Globe,
  Monitor,
  Smartphone,
  Tablet,
  Tag,
  Layers,
  Clock,
  Sparkles,
  Mail,
  MousePointerClick,
  MailOpen,
  RefreshCw,
  FileText,
  Award,
  Activity,
  History,
  Send,
  Trash2,
  Copy,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { SubscribersCommunitySection } from '@/components/SubscribersCommunitySection';

export type StatsRange = 'daily' | 'weekly' | 'monthly' | 'yearly';
export type StatsMainTab = 'traffic' | 'insights' | 'subscribers';

export interface AnalyticsSummaryPayload {
  range: StatsRange;
  todayStr: string;
  hasTrackedTraffic: boolean;
  period?: {
    offset: number;
    label: string;
    startDate: string;
    endDate: string;
    canGoNext: boolean;
  };
  trafficSummary: {
    current: { views: number; visitors: number; likes: number; comments: number };
    previous: { views: number; visitors: number; likes: number; comments: number };
    series: Array<{
      key: string;
      label: string;
      subLabel?: string;
      views: number;
      visitors: number;
      likes: number;
      comments: number;
    }>;
  };
  topPages: Array<{
    path: string;
    title: string;
    slug?: string;
    category?: string;
    views: number;
  }>;
  topBlogsAllTime: Array<{
    id: string;
    slug: string;
    title: string;
    category: string;
    coverImage: string;
    views: number;
    likes: number;
  }>;
  topLocations: Array<{
    code: string;
    country: string;
    views: number;
    percentage: number;
  }>;
  topCategories: Array<{
    category: string;
    views: number;
    likes?: number;
    postsCount: number;
    percentage: number;
  }>;
  topTags: Array<{
    tag: string;
    views: number;
    postsCount: number;
  }>;
  topPlatforms: {
    devices: Array<{ name: string; views: number; percentage: number }>;
    os: Array<{ name: string; views: number; percentage: number }>;
    browsers: Array<{ name: string; views: number; percentage: number }>;
    referrers: Array<{ name: string; views: number; percentage: number }>;
  };
  insights: {
    availableYears: number[];
    yearInReview: {
      year: number;
      posts: number;
      words: number;
      likes: number;
      comments: number;
      views: number;
      visitors: number;
    };
    allTime: {
      views: number;
      trackedViews: number;
      visitors: number;
      posts: number;
      totalArticles: number;
      words: number;
      likes: number;
      comments: number;
    };
    mostPopularTime: {
      bestDay: string | null;
      bestDayPct: number;
      bestHour: number | null;
      bestHourLabel: string | null;
      bestHourPct: number;
    };
    mostPopularDay: {
      date: string;
      formattedDate: string;
      year: number;
      views: number;
      pctOfTotal: number;
    } | null;
  };
  subscribers: {
    total: number;
    ago30: number;
    ago60: number;
    ago90: number;
    growthSeries: Array<{ date: string; label: string; count: number }>;
    latestSubscribers: Array<{
      id: string;
      name: string;
      email: string;
      subscribedAt: string;
      relativeTime: string;
    }>;
    campaigns: Array<{
      id: string;
      blogSlug: string;
      blogTitle: string;
      sentAt: string;
      sentCount: number;
      opens: number;
      totalOpens: number;
      openRate: number;
      clicks: number;
      totalClicks: number;
      clickRate: number;
      status: string;
    }>;
  };
}

interface AdminStatsClientProps {
  initialBlogs: BlogPost[];
  initialSummary?: AnalyticsSummaryPayload | null;
}

function countryCodeToFlag(code: string): string {
  const clean = (code || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(clean)) return '🌐';
  return String.fromCodePoint(...Array.from(clean).map((c) => 127397 + c.charCodeAt(0)));
}

function calcTrendPct(current: number, previous: number): { label: string; positive: boolean } | null {
  if (previous === 0 && current === 0) return null;
  if (previous === 0) return { label: '+100%', positive: true };
  const diff = Math.round(((current - previous) / previous) * 100);
  return {
    label: `${diff >= 0 ? '+' : ''}${diff}%`,
    positive: diff >= 0,
  };
}

export function AdminStatsClient({ initialBlogs, initialSummary }: AdminStatsClientProps) {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [password, setPassword] = useState('');
  const [activeTab, setActiveTab] = useState<StatsMainTab>('traffic');
  const [range, setRange] = useState<StatsRange>('weekly');
  const [periodOffset, setPeriodOffset] = useState<number>(0);
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [platformSubTab, setPlatformSubTab] = useState<'devices' | 'os' | 'browsers' | 'referrers'>('devices');
  const [taxonomySubTab, setTaxonomySubTab] = useState<'categories' | 'tags'>('categories');
  const [emailMetricTab, setEmailMetricTab] = useState<'opened' | 'clicked'>('opened');
  const [summary, setSummary] = useState<AnalyticsSummaryPayload | null>(initialSummary || null);
  const [loading, setLoading] = useState(!initialSummary);
  const [hoveredSubIdx, setHoveredSubIdx] = useState<number | null>(null);
  const [excludeThisBrowser, setExcludeThisBrowser] = useState(true);
  const [clearingHomepage, setClearingHomepage] = useState(false);
  const { showToast } = useToast();

  useEffect(() => {
    const auth = ClientStorage.isAdminAuthenticated();
    setIsAuthenticated(auth);
    if (auth && localStorage.getItem('tmu_exclude_tracking') === null) {
      ClientStorage.setTrackingExcluded(true);
    }
    setExcludeThisBrowser(ClientStorage.shouldSkipAnalyticsTracking());
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const t = sp.get('tab');
      if (t === 'traffic' || t === 'insights' || t === 'subscribers') {
        setActiveTab(t);
      }
    }
  }, []);

  const handleToggleBrowserExclusion = () => {
    const next = !excludeThisBrowser;
    ClientStorage.setTrackingExcluded(next);
    setExcludeThisBrowser(ClientStorage.shouldSkipAnalyticsTracking());
    showToast(
      next
        ? 'This browser is excluded from view and visit counts.'
        : 'Browser exclusion disabled (note: localhost visits are always skipped).',
      'info'
    );
  };

  const handleCopyExcludeLink = () => {
    const url = 'https://themindupgrade.in/?notrack=1';
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    showToast('Copied iPhone exclude link: https://themindupgrade.in/?notrack=1 — open it once on your iPhone Safari/Chrome.', 'success');
  };

  const handleClearHomepageVisits = async () => {
    if (!confirm('Remove all recorded Homepage (/) visits from Traffic Summary & Top Pages?')) return;
    setClearingHomepage(true);
    try {
      const customCreds = ClientStorage.getDynamoCreds();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (customCreds) headers['x-dynamo-creds'] = JSON.stringify(customCreds);

      const res = await fetch('/api/analytics/cleanup', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'clear_homepage' }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(data.message || 'Homepage visits removed from stats!', 'success');
        await fetchSummary(range, selectedYear, periodOffset, true);
      } else {
        showToast(data.error || 'Failed to clear homepage visits', 'error');
      }
    } catch {
      showToast('Failed to reach cleanup endpoint', 'error');
    } finally {
      setClearingHomepage(false);
    }
  };

  const fetchSummary = useCallback(
    async (
      targetRange: StatsRange,
      targetYear: number,
      targetOffset: number = 0,
      forceRefresh = false
    ) => {
      setLoading(true);
      try {
        const customCreds = ClientStorage.getDynamoCreds();
        const headers: Record<string, string> = {};
        if (customCreds) headers['x-dynamo-creds'] = JSON.stringify(customCreds);

        const res = await fetch(
          `/api/analytics/summary?range=${targetRange}&year=${targetYear}&offset=${targetOffset}${forceRefresh ? '&refresh=true' : ''}`,
          { headers, cache: 'no-store' }
        );
        if (res.ok) {
          const data = await res.json();
          setSummary(data);
        }
      } catch {
        // keep previous summary
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!isAuthenticated) return;
    fetchSummary(range, selectedYear, periodOffset);
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchSummary(range, selectedYear, periodOffset);
    }, 120000);
    return () => clearInterval(timer);
  }, [isAuthenticated, range, selectedYear, periodOffset, fetchSummary]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const entered = password.trim();

    if (entered === 'mindupgrade@7531' || entered === 'admin123') {
      showToast('This old password has been disabled.', 'error');
      return;
    }

    try {
      const customCreds = ClientStorage.getDynamoCreds();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (customCreds) headers['x-dynamo-creds'] = JSON.stringify(customCreds);

      const res = await fetch('/api/admin/auth', {
        method: 'POST',
        headers,
        body: JSON.stringify({ password: entered }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (entered !== 'adminpassword@7531') {
          ClientStorage.setCustomAdminPassword(entered);
        } else {
          ClientStorage.setCustomAdminPassword('');
        }
        ClientStorage.setAdminAuthenticated(true);
        setIsAuthenticated(true);
        showToast('Welcome back, Admin!', 'success');
        return;
      }

      showToast(data.error || 'Incorrect password. Please enter your current admin password.', 'error');
      return;
    } catch {}

    if (ClientStorage.validateAdminPassword(entered)) {
      ClientStorage.setAdminAuthenticated(true);
      setIsAuthenticated(true);
      showToast('Welcome back, Admin!', 'success');
    } else {
      showToast('Incorrect password. Please enter the current admin password.', 'error');
    }
  };

  const handleLogout = () => {
    ClientStorage.setAdminAuthenticated(false);
    setIsAuthenticated(false);
    showToast('Logged out of Admin Panel', 'info');
  };

  if (!isAuthenticated) {
    return (
      <div className="min-h-[75vh] flex items-center justify-center px-4 py-12">
        <div className="max-w-md w-full p-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-6 shadow-xl shadow-indigo-950/10 dark:shadow-indigo-950/50 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-48 h-48 bg-indigo-600/10 blur-[80px] pointer-events-none rounded-full" />

          <div className="text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-indigo-600/20 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-500/40 flex items-center justify-center mx-auto shadow-sm">
              <Lock className="w-7 h-7" />
            </div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Admin Authentication</h1>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Enter password to access analytics for themindupgrade.in
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-400 mb-1">
                Admin Secret Password
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password..."
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-600 px-4 py-3 rounded-xl text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>

            <button
              type="submit"
              className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-sm shadow-lg shadow-indigo-600/30 flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Unlock Analytics</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  const fallbackAllTimeViews = (initialBlogs || []).reduce((s, b) => s + (b.views || 0), 0);
  const currTraffic = summary?.trafficSummary.current || { views: 0, visitors: 0, likes: 0, comments: 0 };
  const prevTraffic = summary?.trafficSummary.previous || { views: 0, visitors: 0, likes: 0, comments: 0 };
  const series = summary?.trafficSummary.series || [];
  const maxSeriesViews = Math.max(1, ...series.map((d) => d.views));

  const viewsTrend = calcTrendPct(currTraffic.views, prevTraffic.views);
  const visitorsTrend = calcTrendPct(currTraffic.visitors, prevTraffic.visitors);
  const likesTrend = calcTrendPct(currTraffic.likes, prevTraffic.likes);
  const commentsTrend = calcTrendPct(currTraffic.comments, prevTraffic.comments);

  const defaultRangeLabel =
    range === 'daily'
      ? 'Today (Hourly IST)'
      : range === 'weekly'
        ? 'Last 7 Days'
        : range === 'monthly'
          ? 'This Month'
          : 'This Year';
  const rangeLabel = summary?.period?.label || defaultRangeLabel;

  // Build period options anchored to summary.todayStr (IST) for direct jumping
  const baseTodayStr = summary?.todayStr || new Date().toISOString().slice(0, 10);
  const baseYear = Number(baseTodayStr.slice(0, 4));
  const baseMonthIdx = Number(baseTodayStr.slice(5, 7)) - 1;
  const shiftIsoDate = (isoDate: string, deltaDays: number) => {
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
  };
  const activeDailyDate = summary?.period?.startDate || shiftIsoDate(baseTodayStr, -periodOffset);

  const weekOptions = Array.from({ length: Math.max(16, periodOffset + 1) }, (_, idx) => {
    const endIso = shiftIsoDate(baseTodayStr, -idx * 7);
    const startIso = shiftIsoDate(endIso, -6);
    const fmt = (iso: string, withYr: boolean) =>
      new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        ...(withYr ? { year: 'numeric' } : {}),
        timeZone: 'UTC',
      });
    const text = `${fmt(startIso, false)} – ${fmt(endIso, true)}`;
    return {
      offset: idx,
      label: idx === 0 ? `Current Week (${text})` : text,
    };
  });

  const monthOptions = Array.from({ length: Math.max(24, periodOffset + 1) }, (_, idx) => {
    const dObj = new Date(Date.UTC(baseYear, baseMonthIdx - idx, 1));
    return {
      offset: idx,
      label: dObj.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }),
    };
  });

  const minAvailYear = summary?.insights?.availableYears?.length
    ? Math.min(...summary.insights.availableYears, baseYear - 4)
    : baseYear - 4;
  const maxYearOffsets = Math.max(5, baseYear - minAvailYear + 1, periodOffset + 1);
  const yearOptions = Array.from({ length: maxYearOffsets }, (_, idx) => ({
    offset: idx,
    label: String(baseYear - idx),
  }));

  const platformItems = summary?.topPlatforms?.[platformSubTab] || [];

  // Subscribers growth SVG calculations
  const growthSeries = summary?.subscribers.growthSeries || [];
  const subMax = Math.max(1, ...growthSeries.map((g) => g.count));
  const subMin = Math.max(0, Math.min(...(growthSeries.length ? growthSeries.map((g) => g.count) : [0])) - 1);
  const svgW = 860;
  const svgH = 210;
  const padX = 28;
  const padY = 20;
  const subPoints = growthSeries.map((g, i) => {
    const x =
      growthSeries.length > 1
        ? padX + (i / (growthSeries.length - 1)) * (svgW - padX * 2)
        : svgW / 2;
    const norm = subMax === subMin ? 0.8 : (g.count - subMin) / (subMax - subMin);
    const y = svgH - padY - norm * (svgH - padY * 2);
    return { x, y, ...g };
  });
  const linePath =
    subPoints.length > 0
      ? subPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
      : '';
  const areaPath =
    subPoints.length > 0
      ? `${linePath} L ${subPoints[subPoints.length - 1].x.toFixed(1)} ${(svgH - padY).toFixed(1)} L ${subPoints[0].x.toFixed(1)} ${(svgH - padY).toFixed(1)} Z`
      : '';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      {/* Top Admin Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                Stats &amp; Insights
              </h1>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleToggleBrowserExclusion}
            className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              excludeThisBrowser
                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
            }`}
            title="Skip counting views & visits from this device/browser"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{excludeThisBrowser ? 'Device Excluded: ON' : 'Device Excluded: OFF'}</span>
          </button>
          <button
            onClick={handleCopyExcludeLink}
            className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-indigo-600 border border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            title="Copy link to exclude your iPhone or another browser in 1 tap"
          >
            <Copy className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">iPhone Exclude Link</span>
          </button>
          <button
            onClick={() => fetchSummary(range, selectedYear, periodOffset, true)}
            className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-indigo-600 border border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            title="Refresh live analytics"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <Link
            href="/admin"
            className="px-4 py-2 rounded-xl bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800 text-xs font-semibold transition-colors"
          >
            &larr; Admin Dashboard
          </Link>
          <Link
            href="/admin/new"
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Article</span>
          </Link>
          <button
            onClick={handleLogout}
            className="p-2 rounded-xl bg-white dark:bg-slate-900 text-slate-500 hover:text-rose-600 border border-slate-200 dark:border-slate-800 transition-colors cursor-pointer"
            title="Logout"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* WordPress Jetpack Style Section Tabs + Timeframe Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start">
          {(
            [
              { id: 'traffic', label: 'Traffic', icon: Activity },
              { id: 'insights', label: 'Insights', icon: Sparkles },
              { id: 'subscribers', label: 'Subscribers', icon: Users },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {activeTab === 'traffic' && (
          <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
            <div className="inline-flex items-center p-1 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              {(['daily', 'weekly', 'monthly', 'yearly'] as StatsRange[]).map((r) => (
                <button
                  key={r}
                  onClick={() => {
                    setRange(r);
                    setPeriodOffset(0);
                  }}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold capitalize transition-all cursor-pointer ${
                    range === r
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>

            {/* Period Navigator (< Prev | Date/Week/Month/Year Picker | Next >) */}
            <div className="inline-flex items-center gap-1 p-1 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs">
              <button
                onClick={() => setPeriodOffset((o) => o + 1)}
                className="p-1.5 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                title={`Previous ${range === 'daily' ? 'day' : range === 'weekly' ? 'week' : range === 'monthly' ? 'month' : 'year'}`}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {range === 'daily' && (
                <div className="flex items-center gap-1.5 px-2">
                  <Calendar className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  <input
                    type="date"
                    value={activeDailyDate}
                    max={baseTodayStr}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      const diffDays = Math.round(
                        (Date.parse(`${baseTodayStr}T00:00:00Z`) - Date.parse(`${val}T00:00:00Z`)) /
                          (1000 * 60 * 60 * 24)
                      );
                      setPeriodOffset(Math.max(0, diffDays));
                    }}
                    className="bg-transparent text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer"
                    aria-label="Select date"
                  />
                </div>
              )}

              {range === 'weekly' && (
                <select
                  value={periodOffset}
                  onChange={(e) => setPeriodOffset(Number(e.target.value))}
                  className="bg-transparent px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer"
                  aria-label="Select week"
                >
                  {weekOptions.map((w) => (
                    <option key={w.offset} value={w.offset} className="bg-white dark:bg-slate-900">
                      {w.label}
                    </option>
                  ))}
                </select>
              )}

              {range === 'monthly' && (
                <select
                  value={periodOffset}
                  onChange={(e) => setPeriodOffset(Number(e.target.value))}
                  className="bg-transparent px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer"
                  aria-label="Select month"
                >
                  {monthOptions.map((m) => (
                    <option key={m.offset} value={m.offset} className="bg-white dark:bg-slate-900">
                      {m.label}
                    </option>
                  ))}
                </select>
              )}

              {range === 'yearly' && (
                <select
                  value={periodOffset}
                  onChange={(e) => setPeriodOffset(Number(e.target.value))}
                  className="bg-transparent px-2.5 py-1 text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer"
                  aria-label="Select year"
                >
                  {yearOptions.map((y) => (
                    <option key={y.offset} value={y.offset} className="bg-white dark:bg-slate-900">
                      {y.label}
                    </option>
                  ))}
                </select>
              )}

              <button
                onClick={() => setPeriodOffset((o) => Math.max(0, o - 1))}
                disabled={periodOffset === 0}
                className="p-1.5 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                title={`Next ${range === 'daily' ? 'day' : range === 'weekly' ? 'week' : range === 'monthly' ? 'month' : 'year'}`}
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {periodOffset > 0 && (
                <button
                  onClick={() => setPeriodOffset(0)}
                  className="ml-0.5 px-2.5 py-1 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 text-[11px] font-bold hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors cursor-pointer"
                >
                  Current
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* =====================================================================
          TAB 1: TRAFFIC (Summary, Chart, Top Pages, Locations, Tags/Cats, Platforms)
         ===================================================================== */}
      {activeTab === 'traffic' && (
        <div className="space-y-6">
          {/* Notice banner when live time-series collection has just started or past period has no data */}
          {summary && !summary.hasTrackedTraffic && (
            <div className="p-4 rounded-2xl bg-indigo-50/80 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/60 flex items-start gap-3 text-xs text-indigo-950 dark:text-indigo-200">
              <Activity className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
              {periodOffset > 0 ? (
                <div>
                  <span className="font-bold">No tracked traffic for {rangeLabel}.</span> Use the arrows or selector above to switch to another period or return to{' '}
                  <button
                    onClick={() => setPeriodOffset(0)}
                    className="font-bold underline cursor-pointer"
                  >
                    Current
                  </button>
                  .
                </div>
              ) : (
                <div>
                  <span className="font-bold">Live time-series tracking is active!</span> Daily, hourly, visitor, location, and platform metrics accumulate automatically from every reader visit starting today (your existing{' '}
                  <strong>{fallbackAllTimeViews.toLocaleString()}</strong> historical article views are preserved under <strong>Insights &rarr; All-Time Stats</strong> and <strong>Top Blogs</strong> below).
                </div>
              )}
            </div>
          )}

          {/* 1. Traffic Summary KPI Cards (Views, Visitors, Likes, Comments) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                label: 'Views',
                value: currTraffic.views,
                trend: viewsTrend,
                icon: Eye,
                accent: 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-600 dark:text-cyan-400 border-cyan-200 dark:border-cyan-800/50',
                sub: rangeLabel,
              },
              {
                label: 'Visitors',
                value: currTraffic.visitors,
                trend: visitorsTrend,
                icon: Users,
                accent: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800/50',
                sub: `Unique browsers (${rangeLabel})`,
              },
              {
                label: 'Likes',
                value: currTraffic.likes,
                trend: likesTrend,
                icon: Heart,
                accent: 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border-rose-200 dark:border-rose-800/50',
                sub: `Reactions (${rangeLabel})`,
              },
              {
                label: 'Comments',
                value: currTraffic.comments,
                trend: commentsTrend,
                icon: MessageSquare,
                accent: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800/50',
                sub: `Reader replies (${rangeLabel})`,
              },
            ].map((kpi) => {
              const Icon = kpi.icon;
              return (
                <div
                  key={kpi.label}
                  className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {kpi.label}
                    </span>
                    <div className={`w-9 h-9 rounded-xl border flex items-center justify-center ${kpi.accent}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white">
                      {kpi.value.toLocaleString()}
                    </span>
                    {kpi.trend && (
                      <span
                        className={`text-[11px] font-bold flex items-center gap-0.5 ${
                          kpi.trend.positive
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-500'
                        }`}
                      >
                        {kpi.trend.positive ? (
                          <TrendingUp className="w-3 h-3" />
                        ) : (
                          <TrendingDown className="w-3 h-3" />
                        )}
                        {kpi.trend.label}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500 block">{kpi.sub}</span>
                </div>
              );
            })}
          </div>

          {/* Traffic Bar Chart */}
          <div className="p-6 sm:p-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                  <span>Traffic Summary ({rangeLabel})</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Page views vs. unique visitors over time
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs font-semibold text-slate-600 dark:text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-cyan-500 inline-block" /> Views
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-indigo-500 inline-block" /> Visitors
                </span>
              </div>
            </div>

            <div className="overflow-x-auto overflow-y-hidden">
              <div
                className={`pt-16 pb-1 ${
                  range === 'monthly' ? 'min-w-[680px]' : range === 'daily' ? 'min-w-[600px]' : ''
                }`}
              >
                <div className="h-52 flex items-end justify-between gap-1 sm:gap-2 px-1 border-b border-slate-200 dark:border-slate-800">
                  {series.map((pt, idx) => {
                    const viewH = pt.views > 0 ? Math.max(4, Math.round((pt.views / maxSeriesViews) * 100)) : 0;
                    const visH = pt.visitors > 0 ? Math.max(4, Math.round((pt.visitors / maxSeriesViews) * 100)) : 0;
                    const showLabel =
                      range === 'monthly'
                        ? idx % 5 === 0 || idx === series.length - 1
                        : range === 'daily'
                          ? idx % 3 === 0 || idx === series.length - 1
                          : true;
                    const tooltipAlignClass =
                      idx <= 1
                        ? 'left-0'
                        : idx >= series.length - 2
                          ? 'right-0'
                          : 'left-1/2 -translate-x-1/2';

                    return (
                      <div
                        key={pt.key}
                        className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group relative"
                      >
                        {/* Hover Tooltip (fits cleanly inside pt-16 headroom above bars) */}
                        <div
                          style={{ backgroundColor: '#0f172a', color: '#ffffff' }}
                          className={`absolute -top-12 ${tooltipAlignClass} hidden group-hover:block text-[10px] py-1.5 px-2.5 rounded-xl pointer-events-none z-30 whitespace-nowrap shadow-xl border border-slate-700`}
                        >
                          <span className="block font-bold">
                            {pt.label} {pt.subLabel ? `(${pt.subLabel})` : ''}
                          </span>
                          <span>{pt.views.toLocaleString()} Views</span> ·{' '}
                          <span>{pt.visitors.toLocaleString()} Visitors</span>
                        </div>

                        <div className="w-full max-w-[34px] flex-1 min-h-0 flex items-end gap-0.5 justify-center">
                          <div
                            style={{ height: `${visH}%` }}
                            className="w-1/2 bg-indigo-500/80 rounded-t-sm transition-all duration-300 group-hover:bg-indigo-400"
                            title={`${pt.visitors.toLocaleString()} Visitors`}
                          />
                          <div
                            style={{ height: `${viewH}%` }}
                            className="w-1/2 bg-cyan-500 rounded-t-sm transition-all duration-300 group-hover:bg-cyan-400"
                            title={`${pt.views.toLocaleString()} Views`}
                          />
                        </div>

                        <div className="h-7 shrink-0 flex flex-col items-center justify-start">
                          {showLabel && (
                            <>
                              <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {pt.label}
                              </span>
                              {pt.subLabel && range !== 'monthly' && (
                                <span className="text-[9px] text-slate-400">{pt.subLabel}</span>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* 2. Top Pages & 3. Top Locations Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Top Pages */}
            <div className="lg:col-span-7 p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileText className="w-5 h-5 text-indigo-500" />
                  <span>Top Pages ({rangeLabel})</span>
                </h2>
                <div className="flex items-center gap-2">
                  {summary?.topPages?.some((p) => p.path === '/') && (
                    <button
                      onClick={handleClearHomepageVisits}
                      disabled={clearingHomepage}
                      className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60 text-[11px] font-bold flex items-center gap-1 hover:bg-rose-100 dark:hover:bg-rose-900/40 cursor-pointer disabled:opacity-50"
                      title="Remove recorded Homepage (/) views from analytics"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>{clearingHomepage ? 'Clearing...' : 'Clear Homepage (/) Visits'}</span>
                    </button>
                  )}
                  <span className="text-xs font-semibold text-slate-500">
                    {currTraffic.views.toLocaleString()} views
                  </span>
                </div>
              </div>

              {!summary?.topPages || summary.topPages.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <FileText className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
                  <p className="text-xs text-slate-500">
                    No page views recorded for {rangeLabel}.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {summary.topPages.map((page, i) => {
                    const pct =
                      currTraffic.views > 0 ? Math.round((page.views / currTraffic.views) * 1000) / 10 : 0;
                    const barPct = summary.topPages[0]?.views
                      ? Math.round((page.views / summary.topPages[0].views) * 100)
                      : 0;
                    return (
                      <div key={page.path} className="py-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-3 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[11px] font-bold text-slate-400 w-5">
                              {i + 1}.
                            </span>
                            <Link
                              href={page.path}
                              target="_blank"
                              className="font-semibold text-slate-800 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 truncate flex items-center gap-1"
                            >
                              <span className="truncate">{page.title}</span>
                              <ArrowUpRight className="w-3 h-3 shrink-0 opacity-60" />
                            </Link>
                          </div>
                          <span className="font-extrabold text-slate-900 dark:text-white shrink-0">
                            {page.views.toLocaleString()}{' '}
                            <span className="text-[10px] font-normal text-slate-500">({pct}%)</span>
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-950 overflow-hidden">
                          <div
                            style={{ width: `${barPct}%` }}
                            className="h-full rounded-full bg-indigo-500"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 3. Top Locations (Countries & Views) */}
            <div className="lg:col-span-5 p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Globe className="w-5 h-5 text-emerald-500" />
                  <span>Top Locations</span>
                </h2>
                <span className="text-xs font-semibold text-slate-500">
                  {currTraffic.views.toLocaleString()} views
                </span>
              </div>

              {!summary?.topLocations || summary.topLocations.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <Globe className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
                  <p className="text-xs text-slate-500">
                    No country traffic recorded for {rangeLabel}. Reader locations will appear here automatically on visits.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {summary.topLocations.map((loc) => (
                    <div key={`${loc.code}-${loc.country}`} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                          <span className="text-base">{countryCodeToFlag(loc.code)}</span>
                          <span>{loc.country}</span>
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {loc.views.toLocaleString()}{' '}
                          <span className="text-[10px] font-normal text-slate-500">
                            ({loc.percentage}%)
                          </span>
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-950 overflow-hidden">
                        <div
                          style={{ width: `${Math.min(100, loc.percentage)}%` }}
                          className="h-full rounded-full bg-emerald-500"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 4. Top Tags & Categories + 5. Top Platforms */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Top Tags & Categories */}
            <div className="lg:col-span-6 p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Layers className="w-5 h-5 text-cyan-500" />
                  <span>Top Categories &amp; Tags</span>
                </h2>

                <div className="inline-flex p-0.5 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <button
                    onClick={() => setTaxonomySubTab('categories')}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      taxonomySubTab === 'categories'
                        ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                        : 'text-slate-500'
                    }`}
                  >
                    Categories
                  </button>
                  <button
                    onClick={() => setTaxonomySubTab('tags')}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      taxonomySubTab === 'tags'
                        ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                        : 'text-slate-500'
                    }`}
                  >
                    Tags
                  </button>
                </div>
              </div>

              {taxonomySubTab === 'categories' ? (
                !summary?.topCategories || summary.topCategories.length === 0 ? (
                  <div className="py-12 text-center space-y-2">
                    <Layers className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
                    <p className="text-xs text-slate-500">
                      No category views recorded for {rangeLabel}.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {summary.topCategories.map((cat) => (
                      <div key={cat.category} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-800 dark:text-slate-200">
                            {cat.category}{' '}
                            {cat.postsCount > 0 && (
                              <span className="text-[10px] font-normal text-slate-400">
                                ({cat.postsCount} posts)
                              </span>
                            )}
                          </span>
                          <span className="font-bold text-slate-900 dark:text-white">
                            {cat.views.toLocaleString()} views ({cat.percentage}%)
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-950 overflow-hidden">
                          <div
                            style={{ width: `${Math.min(100, cat.percentage)}%` }}
                            className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-500"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {!summary?.topTags || summary.topTags.length === 0 ? (
                    <div className="py-12 text-center space-y-2">
                      <Tag className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
                      <p className="text-xs text-slate-500">
                        No tag views recorded for {rangeLabel}.
                      </p>
                    </div>
                  ) : (
                    summary.topTags.slice(0, 10).map((t) => (
                      <div key={t.tag} className="py-2.5 flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                          <Tag className="w-3.5 h-3.5 text-indigo-500" />
                          <span>{t.tag}</span>
                          {t.postsCount > 0 && (
                            <span className="text-[10px] text-slate-400 font-normal">
                              ({t.postsCount} articles)
                            </span>
                          )}
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {t.views.toLocaleString()} views
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* 5. Top Platforms (Devices, OS, Browsers, Referrers) */}
            <div className="lg:col-span-6 p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Monitor className="w-5 h-5 text-violet-500" />
                  <span>Top Platforms</span>
                </h2>

                <div className="inline-flex p-0.5 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex-wrap">
                  {(
                    [
                      { id: 'devices', label: 'Devices' },
                      { id: 'os', label: 'OS' },
                      { id: 'browsers', label: 'Browsers' },
                      { id: 'referrers', label: 'Referrers' },
                    ] as const
                  ).map((sub) => (
                    <button
                      key={sub.id}
                      onClick={() => setPlatformSubTab(sub.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        platformSubTab === sub.id
                          ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>
              </div>

              {platformItems.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <Smartphone className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
                  <p className="text-xs text-slate-500">
                    Platform breakdown ({platformSubTab}) will appear as reader visits are tracked for {rangeLabel}.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {platformItems.map((item) => {
                    const Icon =
                      item.name === 'Mobile'
                        ? Smartphone
                        : item.name === 'Tablet'
                          ? Tablet
                          : Monitor;
                    return (
                      <div key={item.name} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                            {platformSubTab === 'devices' && <Icon className="w-3.5 h-3.5 text-violet-500" />}
                            <span>{item.name}</span>
                          </span>
                          <span className="font-bold text-slate-900 dark:text-white">
                            {item.views.toLocaleString()}{' '}
                            <span className="text-[10px] font-normal text-slate-500">
                              ({item.percentage}%)
                            </span>
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-950 overflow-hidden">
                          <div
                            style={{ width: `${Math.min(100, item.percentage)}%` }}
                            className="h-full rounded-full bg-violet-500"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 2: SITE INSIGHTS (Matching WordPress Jetpack Site Insights screenshot)
         ===================================================================== */}
      {activeTab === 'insights' && summary && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">Site insights</h2>
            <span className="text-xs text-slate-500">Editorial output &amp; all-time milestones</span>
          </div>

          {/* Year in Review Full-Width Card */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <Calendar className="w-4 h-4 text-slate-500" />
                <span>Year in review</span>
              </div>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                {summary.insights.availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800">
              <div className="p-6 text-center space-y-1.5">
                <div className="text-xs text-slate-500 flex items-center justify-center gap-1.5">
                  <FileText className="w-3.5 h-3.5" />
                  <span>Posts</span>
                </div>
                <div className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white">
                  {summary.insights.yearInReview.posts.toLocaleString()}
                </div>
              </div>

              <div className="p-6 text-center space-y-1.5">
                <div className="text-xs text-slate-500 flex items-center justify-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" />
                  <span>Words</span>
                </div>
                <div className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white">
                  {summary.insights.yearInReview.words.toLocaleString()}
                </div>
              </div>

              <div className="p-6 text-center space-y-1.5">
                <div className="text-xs text-slate-500 flex items-center justify-center gap-1.5">
                  <Heart className="w-3.5 h-3.5" />
                  <span>Likes</span>
                </div>
                <div className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white">
                  {summary.insights.yearInReview.likes.toLocaleString()}
                </div>
              </div>

              <div className="p-6 text-center space-y-1.5">
                <div className="text-xs text-slate-500 flex items-center justify-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Comments</span>
                </div>
                <div className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white">
                  {summary.insights.yearInReview.comments.toLocaleString()}
                </div>
              </div>
            </div>
          </div>

          {/* 3-Column Bottom Row: All-time stats | Most popular time | Most popular day */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* All-time stats */}
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <History className="w-4 h-4 text-slate-500" />
                <span>All-time stats</span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {[
                  { label: 'Views', value: summary.insights.allTime.views, icon: Eye },
                  { label: 'Visitors', value: summary.insights.allTime.visitors, icon: Users },
                  { label: 'Posts', value: summary.insights.allTime.posts, icon: FileText },
                  { label: 'Comments', value: summary.insights.allTime.comments, icon: MessageSquare },
                ].map((row) => {
                  const Icon = row.icon;
                  return (
                    <div key={row.label} className="px-6 py-4 flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-400 flex items-center gap-2">
                        <Icon className="w-4 h-4 text-slate-400" />
                        <span>{row.label}</span>
                      </span>
                      <span className="text-2xl font-extrabold text-slate-900 dark:text-white">
                        {row.value.toLocaleString()}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Most popular time */}
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col">
              <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <Clock className="w-4 h-4 text-slate-500" />
                <span>Most popular time</span>
              </div>
              <div className="flex-1 p-6 flex items-center">
                {summary.insights.mostPopularTime.bestDay ? (
                  <div className="grid grid-cols-2 gap-6 w-full">
                    <div className="space-y-1">
                      <span className="text-xs font-semibold text-slate-500 block">Best day</span>
                      <span className="text-2xl font-extrabold text-slate-900 dark:text-white block">
                        {summary.insights.mostPopularTime.bestDay}
                      </span>
                      <span className="text-xs text-slate-500 block">
                        {summary.insights.mostPopularTime.bestDayPct}% of views
                      </span>
                    </div>
                    <div className="space-y-1">
                      <span className="text-xs font-semibold text-slate-500 block">Best hour</span>
                      <span className="text-2xl font-extrabold text-slate-900 dark:text-white block">
                        {summary.insights.mostPopularTime.bestHourLabel || '—'}
                      </span>
                      <span className="text-xs text-slate-500 block">
                        {summary.insights.mostPopularTime.bestHourPct}% of views
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 text-center w-full">
                    Collecting hourly &amp; weekday visit timestamps — check back after your first tracked visits.
                  </p>
                )}
              </div>
            </div>

            {/* Most popular day */}
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col">
              <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <Award className="w-4 h-4 text-slate-500" />
                <span>Most popular day</span>
              </div>
              <div className="flex-1 p-6 flex items-center">
                {summary.insights.mostPopularDay ? (
                  <div className="grid grid-cols-2 gap-6 w-full">
                    <div className="space-y-1">
                      <span className="text-xs font-semibold text-slate-500 block">Day</span>
                      <span className="text-2xl font-extrabold text-slate-900 dark:text-white block">
                        {summary.insights.mostPopularDay.formattedDate}
                      </span>
                      <span className="text-xs text-slate-500 block">
                        {summary.insights.mostPopularDay.year}
                      </span>
                    </div>
                    <div className="space-y-1">
                      <span className="text-xs font-semibold text-slate-500 block">Views</span>
                      <span className="text-2xl font-extrabold text-slate-900 dark:text-white block">
                        {summary.insights.mostPopularDay.views.toLocaleString()}
                      </span>
                      <span className="text-xs text-slate-500 block">
                        {summary.insights.mostPopularDay.pctOfTotal}% of views
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 text-center w-full">
                    Your highest-traffic calendar day will appear once daily views are recorded.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* All-Time Top Read Articles (moved cleanly to Insights) */}
          {summary.topBlogsAllTime && summary.topBlogsAllTime.length > 0 && (
            <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-500" />
                  <span>Top Read Articles (All-Time)</span>
                </h3>
                <span className="text-xs text-slate-500">Historical Article Totals</span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {summary.topBlogsAllTime.slice(0, 8).map((blog, i) => {
                  const topMax = summary.topBlogsAllTime[0]?.views || 1;
                  const pct = blog.views > 0 ? Math.round((blog.views / topMax) * 100) : 0;
                  return (
                    <div key={blog.id} className="py-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[11px] font-bold text-slate-400 w-5">{i + 1}.</span>
                          <Link
                            href={`/blog/${blog.slug}`}
                            target="_blank"
                            className="font-semibold text-slate-800 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 truncate"
                          >
                            {blog.title}
                          </Link>
                        </div>
                        <span className="font-extrabold text-slate-900 dark:text-white shrink-0">
                          {blog.views.toLocaleString()} views
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-950 overflow-hidden">
                        <div
                          style={{ width: `${pct}%` }}
                          className="h-full rounded-full bg-amber-500"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 3: SUBSCRIBERS STATS (Matching WordPress Jetpack Subscribers screenshot)
         ===================================================================== */}
      {activeTab === 'subscribers' && summary && (
        <div className="space-y-6">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">Subscribers stats</h2>
            <Link
              href="/admin"
              className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send Newsletter Campaign &rarr;</span>
            </Link>
          </div>

          {/* Subscribers Line/Area Growth Chart */}
          <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
            <div className="flex items-baseline justify-between">
              <div>
                <span className="text-xs font-semibold text-slate-500 block">Subscribers</span>
                <span className="text-3xl font-black text-slate-900 dark:text-white">
                  {summary.subscribers.total.toLocaleString()}
                </span>
              </div>
              {hoveredSubIdx !== null && subPoints[hoveredSubIdx] && (
                <div className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold shadow-md">
                  {subPoints[hoveredSubIdx].label}: {subPoints[hoveredSubIdx].count} Subscribers
                </div>
              )}
            </div>

            <div className="w-full overflow-x-auto">
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full min-w-[540px] h-52 overflow-visible">
                <defs>
                  <linearGradient id="subAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                {/* Horizontal grid lines */}
                {[0.25, 0.5, 0.75, 1].map((f) => {
                  const yPos = padY + (1 - f) * (svgH - padY * 2);
                  return (
                    <line
                      key={f}
                      x1={padX}
                      y1={yPos}
                      x2={svgW - padX}
                      y2={yPos}
                      stroke="currentColor"
                      className="text-slate-100 dark:text-slate-800"
                      strokeWidth="1"
                    />
                  );
                })}
                {areaPath && <path d={areaPath} fill="url(#subAreaGrad)" />}
                {linePath && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke="#2563eb"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {subPoints.map((p, idx) => (
                  <g key={p.date}>
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={hoveredSubIdx === idx ? 5 : 2.5}
                      fill={hoveredSubIdx === idx ? '#1d4ed8' : '#2563eb'}
                      className="cursor-pointer transition-all"
                      onMouseEnter={() => setHoveredSubIdx(idx)}
                      onMouseLeave={() => setHoveredSubIdx(null)}
                    />
                    {(idx % 5 === 0 || idx === subPoints.length - 1) && (
                      <text
                        x={p.x}
                        y={svgH - 2}
                        textAnchor="middle"
                        className="fill-slate-400 text-[10px]"
                      >
                        {p.label}
                      </text>
                    )}
                  </g>
                ))}
              </svg>
            </div>
          </div>

          {/* Subscriber Highlights (All-time | 30d ago | 60d ago | 90d ago) */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <History className="w-4 h-4 text-slate-500" />
              <span>Subscriber highlights</span>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800">
              {[
                { label: 'All-time subscribers', value: summary.subscribers.total },
                { label: '30 days ago', value: summary.subscribers.ago30 },
                { label: '60 days ago', value: summary.subscribers.ago60 },
                { label: '90 days ago', value: summary.subscribers.ago90 },
              ].map((hl) => (
                <div key={hl.label} className="p-6 text-center space-y-1">
                  <span className="text-xs text-slate-500 block">{hl.label}</span>
                  <span className="text-3xl font-extrabold text-slate-900 dark:text-white block">
                    {hl.value.toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 2-Column: Latest Subscribers | Latest Emails Sent (Opened / Clicked) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Latest Subscribers */}
            <div className="lg:col-span-5 p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-500" />
                <span>Latest subscribers</span>
              </h3>

              {summary.subscribers.latestSubscribers.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">No subscribers yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {summary.subscribers.latestSubscribers.map((sub) => {
                    const initials = (sub.name || sub.email).slice(0, 2).toUpperCase();
                    return (
                      <div key={sub.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-bold text-xs flex items-center justify-center shrink-0">
                            {initials}
                          </div>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-slate-900 dark:text-white block truncate">
                              {sub.name}
                            </span>
                            <span className="text-[11px] text-slate-500 block truncate">
                              {sub.email}
                            </span>
                          </div>
                        </div>
                        <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                          {sub.relativeTime}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Latest Emails Sent (Opened | Clicked) */}
            <div className="lg:col-span-7 p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Mail className="w-4 h-4 text-indigo-500" />
                  <span>Latest emails sent</span>
                </h3>

                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                  <button
                    onClick={() => setEmailMetricTab('opened')}
                    className={`px-3 py-1 text-xs font-bold flex items-center gap-1 cursor-pointer ${
                      emailMetricTab === 'opened'
                        ? 'bg-slate-900 text-white dark:bg-indigo-600'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <MailOpen className="w-3 h-3" />
                    <span>Opened</span>
                  </button>
                  <button
                    onClick={() => setEmailMetricTab('clicked')}
                    className={`px-3 py-1 text-xs font-bold flex items-center gap-1 cursor-pointer ${
                      emailMetricTab === 'clicked'
                        ? 'bg-slate-900 text-white dark:bg-indigo-600'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <MousePointerClick className="w-3 h-3" />
                    <span>Clicked</span>
                  </button>
                </div>
              </div>

              {summary.subscribers.campaigns.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <Mail className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
                  <p className="text-xs text-slate-500">
                    No newsletter campaigns sent yet. Publish a new article or send one from{' '}
                    <Link href="/admin" className="text-indigo-600 dark:text-indigo-400 font-bold underline">
                      Admin &rarr; Newsletter
                    </Link>{' '}
                    to track live Open and Click rates here!
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                      <tr>
                        <th className="py-2 pr-3">Email</th>
                        <th className="py-2 px-2 text-right">Sent</th>
                        <th className="py-2 px-2 text-right">
                          {emailMetricTab === 'opened' ? 'Opens' : 'Clicks'}
                        </th>
                        <th className="py-2 pl-2 text-right">
                          {emailMetricTab === 'opened' ? 'Open Rate' : 'Click Rate'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {summary.subscribers.campaigns.map((camp) => (
                        <tr key={camp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-3 pr-3">
                            <Link
                              href={`/blog/${camp.blogSlug}`}
                              target="_blank"
                              className="font-semibold text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 block line-clamp-1"
                            >
                              {camp.blogTitle}
                            </Link>
                            <span className="text-[10px] text-slate-400">
                              {formatDateDDMMYYYY(camp.sentAt)} · {camp.status}
                            </span>
                          </td>
                          <td className="py-3 px-2 text-right font-medium text-slate-600 dark:text-slate-400">
                            {camp.sentCount}
                          </td>
                          <td className="py-3 px-2 text-right font-bold text-slate-900 dark:text-white">
                            {emailMetricTab === 'opened' ? camp.opens : camp.clicks}
                          </td>
                          <td className="py-3 pl-2 text-right font-extrabold text-indigo-600 dark:text-indigo-400">
                            {emailMetricTab === 'opened' ? `${camp.openRate}%` : `${camp.clickRate}%`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Full Subscribers Directory Management */}
          <SubscribersCommunitySection
            title="Subscribers & Email Directory"
            description="Manage active community subscribers and export addresses (showing max 10 at a time with pagination)"
            isAdmin={true}
          />
        </div>
      )}
    </div>
  );
}
