import fs from 'fs';
import os from 'os';
import path from 'path';
import { BlogPost, Comment, DailyAnalyticsRecord, EmailCampaign, Subscriber } from '@/types/blog';
import {
  isDynamoDBConfigured,
  getAllAnalyticsDaysFromDynamoDB,
  getAllEmailCampaignsFromDynamoDB,
  getIstDateParts,
  recordPageViewAnalyticsInDynamoDB,
  removeHomepageVisitsFromDynamoDB,
} from '@/lib/dynamodb';
import { getBlogsServerAsync } from '@/lib/blog-service';
import { getCommentsServerAsync } from '@/lib/comment-service';
import { getSubscribersServerAsync } from '@/lib/subscriber-service';
import { parseDate } from '@/lib/date-utils';
import { scaleCountMapToTotal } from '@/lib/analytics-utils';

const TMP_ANALYTICS_FILE = path.join(os.tmpdir(), 'tmu_analytics_days.json');
const TMP_CAMPAIGNS_FILE = path.join(os.tmpdir(), 'tmu_email_campaigns.json');

// In-memory IP -> Country cache (bounded)
const ipCountryCache = new Map<string, { code: string; name: string }>();

const TIMEZONE_TO_COUNTRY: Record<string, { code: string; name: string }> = {
  'Asia/Kolkata': { code: 'IN', name: 'India' },
  'Asia/Calcutta': { code: 'IN', name: 'India' },
  'America/New_York': { code: 'US', name: 'United States' },
  'America/Chicago': { code: 'US', name: 'United States' },
  'America/Denver': { code: 'US', name: 'United States' },
  'America/Los_Angeles': { code: 'US', name: 'United States' },
  'Europe/London': { code: 'GB', name: 'United Kingdom' },
  'Asia/Dubai': { code: 'AE', name: 'United Arab Emirates' },
  'Asia/Singapore': { code: 'SG', name: 'Singapore' },
  'Australia/Sydney': { code: 'AU', name: 'Australia' },
  'America/Toronto': { code: 'CA', name: 'Canada' },
  'Europe/Berlin': { code: 'DE', name: 'Germany' },
  'Europe/Paris': { code: 'FR', name: 'France' },
  'Asia/Tokyo': { code: 'JP', name: 'Japan' },
};

function resolveCountryName(code: string): string {
  const clean = code.trim().toUpperCase();
  if (!clean || clean === 'XX' || clean === 'UNKNOWN') return 'Unknown';
  try {
    const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
    return regionNames.of(clean) || clean;
  } catch {
    return clean;
  }
}

export async function detectVisitorCountry(
  headers: Headers,
  timezoneHint?: string
): Promise<{ code: string; name: string; key: string }> {
  // 1. Check CDN / Reverse Proxy headers (AWS CloudFront, Cloudflare, Vercel)
  const cfCountry =
    headers.get('cloudfront-viewer-country') ||
    headers.get('x-vercel-ip-country') ||
    headers.get('cf-ipcountry') ||
    '';

  if (cfCountry && cfCountry.length === 2 && cfCountry.toUpperCase() !== 'XX') {
    const code = cfCountry.toUpperCase();
    const headerName = headers.get('cloudfront-viewer-country-name');
    const name = headerName && headerName.trim() ? headerName.trim() : resolveCountryName(code);
    return { code, name, key: `${code}|${name}` };
  }

  // 2. Check client IP via x-forwarded-for / x-real-ip
  const forwarded = headers.get('x-forwarded-for') || headers.get('x-real-ip') || '';
  const rawIp = forwarded.split(',')[0].trim();
  const isPrivateIp =
    !rawIp ||
    rawIp === '::1' ||
    rawIp === '127.0.0.1' ||
    rawIp.startsWith('10.') ||
    rawIp.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(rawIp);

  if (!isPrivateIp) {
    const cached = ipCountryCache.get(rawIp);
    if (cached) {
      return { ...cached, key: `${cached.code}|${cached.name}` };
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 700);
      const res = await fetch(`https://ipwho.is/${encodeURIComponent(rawIp)}`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        const geo = await res.json();
        if (geo && geo.success !== false && geo.country_code) {
          const code = String(geo.country_code).toUpperCase();
          const name = String(geo.country || resolveCountryName(code));
          if (ipCountryCache.size > 2000) ipCountryCache.clear();
          ipCountryCache.set(rawIp, { code, name });
          return { code, name, key: `${code}|${name}` };
        }
      }
    } catch {
      // Timeout or network error - proceed to fallback
    }
  }

  // 3. Timezone hint fallback
  if (timezoneHint && TIMEZONE_TO_COUNTRY[timezoneHint]) {
    const tz = TIMEZONE_TO_COUNTRY[timezoneHint];
    return { ...tz, key: `${tz.code}|${tz.name}` };
  }

  return { code: 'IN', name: 'India', key: 'IN|India' };
}

// Local tmp helpers (used alongside DynamoDB or when DynamoDB is not configured)
function readLocalAnalyticsDays(): DailyAnalyticsRecord[] {
  try {
    if (fs.existsSync(TMP_ANALYTICS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TMP_ANALYTICS_FILE, 'utf-8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function writeLocalAnalyticsDays(days: DailyAnalyticsRecord[]): void {
  try {
    fs.writeFileSync(TMP_ANALYTICS_FILE, JSON.stringify(days, null, 2), 'utf-8');
  } catch {}
}

export function readLocalEmailCampaigns(): EmailCampaign[] {
  try {
    if (fs.existsSync(TMP_CAMPAIGNS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TMP_CAMPAIGNS_FILE, 'utf-8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

export function writeLocalEmailCampaign(campaign: EmailCampaign): void {
  try {
    const existing = readLocalEmailCampaigns();
    const filtered = existing.filter((c) => c.id !== campaign.id);
    filtered.unshift(campaign);
    fs.writeFileSync(TMP_CAMPAIGNS_FILE, JSON.stringify(filtered.slice(0, 100), null, 2), 'utf-8');
  } catch {}
}

export function recordLocalEmailCampaignEvent(
  campaignId: string,
  eventType: 'open' | 'click',
  recipientHash?: string
): void {
  try {
    const existing = readLocalEmailCampaigns();
    const idx = existing.findIndex(
      (c) => c.id === campaignId || c.id === `campaign#${campaignId}`
    );
    if (idx === -1) return;
    const item = existing[idx];
    if (eventType === 'open') {
      item.opens = (item.opens || 0) + 1;
      if (recipientHash) {
        item.openedBy = Array.from(new Set([...(item.openedBy || []), recipientHash]));
      }
    } else {
      item.clicks = (item.clicks || 0) + 1;
      if (recipientHash) {
        item.clickedBy = Array.from(new Set([...(item.clickedBy || []), recipientHash]));
      }
    }
    fs.writeFileSync(TMP_CAMPAIGNS_FILE, JSON.stringify(existing, null, 2), 'utf-8');
  } catch {}
}

export async function trackPageViewAsync(event: {
  path: string;
  title?: string;
  visitorId?: string;
  countryKey: string;
  device: string;
  os: string;
  browser: string;
  referrer: string;
  category?: string;
  tags?: string[];
}): Promise<boolean> {
  // 1. Write to DynamoDB
  let dbSuccess = false;
  if (isDynamoDBConfigured()) {
    dbSuccess = await recordPageViewAnalyticsInDynamoDB(event);
  }

  // 2. Also update local fallback if DynamoDB is not configured
  if (!isDynamoDBConfigured()) {
    const { dateStr, hourStr } = getIstDateParts();
    const days = readLocalAnalyticsDays();
    let day = days.find((d) => d.date === dateStr);
    if (!day) {
      day = {
        id: `analytics#${dateStr}`,
        date: dateStr,
        views: 0,
        likes: 0,
        comments: 0,
        visitorIds: [],
        pages: {},
        pageTitles: {},
        countries: {},
        devices: {},
        os: {},
        browsers: {},
        referrers: {},
        hours: {},
        categories: {},
        tags: {},
      };
      days.push(day);
    }

    day.views += 1;
    if (event.visitorId && !day.visitorIds.includes(event.visitorId)) {
      day.visitorIds.push(event.visitorId);
    }
    const cleanPath = String(event.path || '/').split('?')[0] || '/';
    day.pages[cleanPath] = (day.pages[cleanPath] || 0) + 1;
    if (event.title) day.pageTitles[cleanPath] = event.title;
    day.countries[event.countryKey] = (day.countries[event.countryKey] || 0) + 1;
    day.devices[event.device] = (day.devices[event.device] || 0) + 1;
    day.os[event.os] = (day.os[event.os] || 0) + 1;
    day.browsers[event.browser] = (day.browsers[event.browser] || 0) + 1;
    day.referrers[event.referrer] = (day.referrers[event.referrer] || 0) + 1;
    day.hours[hourStr] = (day.hours[hourStr] || 0) + 1;
    if (event.category) day.categories[event.category] = (day.categories[event.category] || 0) + 1;
    if (Array.isArray(event.tags)) {
      for (const t of event.tags) {
        if (t) day.tags[t] = (day.tags[t] || 0) + 1;
      }
    }
    writeLocalAnalyticsDays(days);
    return true;
  }

  return dbSuccess;
}

function formatHourLabel(hourNum: number): string {
  if (hourNum === 0) return '12 am';
  if (hourNum < 12) return `${hourNum} am`;
  if (hourNum === 12) return '12 pm';
  return `${hourNum - 12} pm`;
}

function shiftDateStr(dateStr: string, offsetDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().slice(0, 10);
}

function countWordsInHtml(html?: string): number {
  if (!html) return 0;
  const plain = html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .trim();
  if (!plain) return 0;
  return plain.split(/\s+/).filter(Boolean).length;
}

function formatRelativeTime(dateInput: string): string {
  const parsed = parseDate(dateInput);
  const diffMs = Date.now() - parsed.getTime();
  const diffDays = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return '1 day ago';
  if (diffDays < 30) return `${diffDays} days ago`;
  const months = Math.floor(diffDays / 30);
  if (months < 12) return `${months} month${months > 1 ? 's' : ''} ago`;
  const years = Math.floor(diffDays / 365);
  return `${years} year${years > 1 ? 's' : ''} ago`;
}

export type StatsRange = 'daily' | 'weekly' | 'monthly' | 'yearly';

function formatDateLabel(dateStr: string, includeYear = false): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(includeYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
}

export async function getAnalyticsSummaryAsync(
  range: StatsRange = 'weekly',
  selectedYearInput?: number,
  bypassCache = false,
  periodOffsetInput: number = 0
) {
  const { dateStr: todayStr } = getIstDateParts();
  const currentYear = Number(todayStr.slice(0, 4));
  const currentMonthIdx = Number(todayStr.slice(5, 7)) - 1; // 0-11
  const selectedYear = selectedYearInput || currentYear;
  const periodOffset = Math.max(0, Math.min(3650, Math.floor(Number(periodOffsetInput) || 0)));

  const [dynamoDays, blogs, comments, subscribers, dynamoCampaigns] = await Promise.all([
    isDynamoDBConfigured() ? getAllAnalyticsDaysFromDynamoDB({ bypassCache }) : Promise.resolve(null),
    getBlogsServerAsync(bypassCache),
    getCommentsServerAsync(undefined, bypassCache),
    getSubscribersServerAsync(bypassCache),
    isDynamoDBConfigured() ? getAllEmailCampaignsFromDynamoDB({ bypassCache }) : Promise.resolve(null),
  ]);

  const rawDays: DailyAnalyticsRecord[] = dynamoDays !== null ? dynamoDays : readLocalAnalyticsDays();
  // Normalize each day so pages, countries, devices, os, browsers, referrers, hours sum to day.views
  // and unique visitors on any day never exceed canonicalViews (prevents post-cleanup skew)
  const days: DailyAnalyticsRecord[] = rawDays.map((d) => {
    const pagesSum = Object.values(d.pages || {}).reduce((s, v) => s + Number(v || 0), 0);
    const hasPages = Object.keys(d.pages || {}).length > 0;
    const canonicalViews = hasPages ? pagesSum : Number(d.views || 0);
    const cleanVisitorIds = Array.isArray(d.visitorIds)
      ? d.visitorIds.map(String).filter(Boolean)
      : [];
    const cappedVisitorIds =
      canonicalViews <= 0
        ? []
        : cleanVisitorIds.length > canonicalViews
          ? cleanVisitorIds.slice(0, canonicalViews)
          : cleanVisitorIds;
    return {
      ...d,
      views: canonicalViews,
      visitorIds: cappedVisitorIds,
      countries: scaleCountMapToTotal(d.countries, canonicalViews),
      devices: scaleCountMapToTotal(d.devices, canonicalViews),
      os: scaleCountMapToTotal(d.os, canonicalViews),
      browsers: scaleCountMapToTotal(d.browsers, canonicalViews),
      referrers: scaleCountMapToTotal(d.referrers, canonicalViews),
      hours: scaleCountMapToTotal(d.hours, canonicalViews),
    };
  });
  const campaigns: EmailCampaign[] =
    dynamoCampaigns !== null ? dynamoCampaigns : readLocalEmailCampaigns();

  const dayMap = new Map<string, DailyAnalyticsRecord>();
  for (const d of days) {
    if (d && d.date) dayMap.set(d.date, d);
  }

  // Determine active date ranges for Traffic Summary (exact parity with chart series)
  let currentDates: string[] = [];
  let previousDates: string[] = [];
  let periodLabel = '';
  let periodStart = todayStr;
  let periodEnd = todayStr;
  let targetYearForSeries = currentYear;
  let targetDateForDaily = todayStr;

  if (range === 'daily') {
    targetDateForDaily = shiftDateStr(todayStr, -periodOffset);
    const prevDate = shiftDateStr(targetDateForDaily, -1);
    currentDates = [targetDateForDaily];
    previousDates = [prevDate];
    periodStart = targetDateForDaily;
    periodEnd = targetDateForDaily;
    periodLabel =
      periodOffset === 0
        ? `Today (${formatDateLabel(targetDateForDaily, true)})`
        : periodOffset === 1
          ? `Yesterday (${formatDateLabel(targetDateForDaily, true)})`
          : formatDateLabel(targetDateForDaily, true);
  } else if (range === 'weekly') {
    const endDate = shiftDateStr(todayStr, -periodOffset * 7);
    const startDate = shiftDateStr(endDate, -6);
    for (let i = 6; i >= 0; i--) currentDates.push(shiftDateStr(endDate, -i));
    for (let i = 13; i >= 7; i--) previousDates.push(shiftDateStr(endDate, -i));
    periodStart = startDate;
    periodEnd = endDate;
    const sameYear = startDate.slice(0, 4) === endDate.slice(0, 4);
    const spanText = sameYear
      ? `${formatDateLabel(startDate)} – ${formatDateLabel(endDate, true)}`
      : `${formatDateLabel(startDate, true)} – ${formatDateLabel(endDate, true)}`;
    periodLabel = periodOffset === 0 ? `Last 7 Days (${spanText})` : spanText;
  } else if (range === 'monthly') {
    const targetMonthDate = new Date(Date.UTC(currentYear, currentMonthIdx - periodOffset, 1));
    const targetY = targetMonthDate.getUTCFullYear();
    const targetMIdx = targetMonthDate.getUTCMonth(); // 0-11
    const ym = targetMonthDate.toISOString().slice(0, 7);
    const daysInMonth = new Date(Date.UTC(targetY, targetMIdx + 1, 0)).getUTCDate();
    for (let d = 1; d <= daysInMonth; d++) {
      currentDates.push(`${ym}-${String(d).padStart(2, '0')}`);
    }

    const prevMonthDate = new Date(Date.UTC(targetY, targetMIdx - 1, 1));
    const prevYm = prevMonthDate.toISOString().slice(0, 7);
    const prevDaysInMonth = new Date(
      Date.UTC(prevMonthDate.getUTCFullYear(), prevMonthDate.getUTCMonth() + 1, 0)
    ).getUTCDate();
    for (let d = 1; d <= prevDaysInMonth; d++) {
      previousDates.push(`${prevYm}-${String(d).padStart(2, '0')}`);
    }

    periodStart = `${ym}-01`;
    periodEnd = `${ym}-${String(daysInMonth).padStart(2, '0')}`;
    periodLabel = targetMonthDate.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  } else {
    // Yearly: full calendar year (Jan – Dec) for the selected year offset
    targetYearForSeries = currentYear - periodOffset;
    const yearStart = `${targetYearForSeries}-01-01`;
    const yearEnd = `${targetYearForSeries}-12-31`;
    let cursor = yearStart;
    while (cursor <= yearEnd) {
      currentDates.push(cursor);
      cursor = shiftDateStr(cursor, 1);
    }

    const prevY = targetYearForSeries - 1;
    let prevCursor = `${prevY}-01-01`;
    const prevEnd = `${prevY}-12-31`;
    while (prevCursor <= prevEnd) {
      previousDates.push(prevCursor);
      prevCursor = shiftDateStr(prevCursor, 1);
    }

    periodStart = yearStart;
    periodEnd = yearEnd;
    periodLabel = `Year ${targetYearForSeries}`;
  }

  const aggregateDates = (dateList: string[]) => {
    let views = 0;
    let likes = 0;
    let commentCount = 0;
    const visitors = new Set<string>();
    const pages: Record<string, number> = {};
    const pageTitles: Record<string, string> = {};
    const countries: Record<string, number> = {};
    const devices: Record<string, number> = {};
    const os: Record<string, number> = {};
    const browsers: Record<string, number> = {};
    const referrers: Record<string, number> = {};
    const categories: Record<string, number> = {};
    const tags: Record<string, number> = {};
    const hours: Record<string, number> = {};

    for (const dt of dateList) {
      const rec = dayMap.get(dt);
      if (!rec) continue;
      views += rec.views || 0;
      likes += rec.likes || 0;
      commentCount += rec.comments || 0;
      for (const v of rec.visitorIds || []) visitors.add(v);

      const mergeCounts = (target: Record<string, number>, src?: Record<string, number>) => {
        if (!src) return;
        for (const [k, val] of Object.entries(src)) {
          target[k] = (target[k] || 0) + Number(val || 0);
        }
      };
      mergeCounts(pages, rec.pages);
      mergeCounts(countries, rec.countries);
      mergeCounts(devices, rec.devices);
      mergeCounts(os, rec.os);
      mergeCounts(browsers, rec.browsers);
      mergeCounts(referrers, rec.referrers);
      mergeCounts(categories, rec.categories);
      mergeCounts(tags, rec.tags);
      mergeCounts(hours, rec.hours);
      if (rec.pageTitles) {
        for (const [p, t] of Object.entries(rec.pageTitles)) {
          if (t) pageTitles[p] = t;
        }
      }
    }

    return {
      views,
      visitors: visitors.size,
      likes,
      comments: commentCount,
      pages,
      pageTitles,
      countries,
      devices,
      os,
      browsers,
      referrers,
      categories,
      tags,
      hours,
    };
  };

  const currAgg = aggregateDates(currentDates);
  const prevAgg = aggregateDates(previousDates);

  // Build chart series
  const series: Array<{
    key: string;
    label: string;
    subLabel?: string;
    views: number;
    visitors: number;
    likes: number;
    comments: number;
  }> = [];

  if (range === 'daily') {
    const dayRec = dayMap.get(targetDateForDaily);
    const totalDayViews = dayRec?.views || 0;
    const totalDayVisitors = dayRec?.visitorIds?.length || 0;
    for (let h = 0; h < 24; h++) {
      const hh = String(h).padStart(2, '0');
      const hv = Number(dayRec?.hours?.[hh] || 0);
      const estVisitors =
        totalDayViews > 0 ? Math.min(hv, Math.round((hv / totalDayViews) * totalDayVisitors)) : 0;
      series.push({
        key: hh,
        label: formatHourLabel(h),
        views: hv,
        visitors: estVisitors,
        likes: 0,
        comments: 0,
      });
    }
  } else if (range === 'weekly' || range === 'monthly') {
    for (const dt of currentDates) {
      const rec = dayMap.get(dt);
      const parsed = new Date(`${dt}T00:00:00Z`);
      const label = parsed.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
      const subLabel = parsed.toLocaleDateString('en-US', {
        weekday: 'short',
        timeZone: 'UTC',
      });
      series.push({
        key: dt,
        label,
        subLabel,
        views: rec?.views || 0,
        visitors: rec?.visitorIds?.length || 0,
        likes: rec?.likes || 0,
        comments: rec?.comments || 0,
      });
    }
  } else {
    // Yearly -> all 12 calendar months (Jan – Dec) of selected year
    for (let mIdx = 0; mIdx < 12; mIdx++) {
      const dObj = new Date(Date.UTC(targetYearForSeries, mIdx, 1));
      const ym = dObj.toISOString().slice(0, 7); // YYYY-MM
      const label = dObj.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
      const subLabel = String(targetYearForSeries);
      const monthDays = days.filter((d) => d.date.startsWith(ym));
      const mVisitors = new Set<string>();
      let mViews = 0;
      let mLikes = 0;
      let mComments = 0;
      for (const md of monthDays) {
        mViews += md.views || 0;
        mLikes += md.likes || 0;
        mComments += md.comments || 0;
        for (const v of md.visitorIds || []) mVisitors.add(v);
      }
      series.push({
        key: ym,
        label,
        subLabel,
        views: mViews,
        visitors: mVisitors.size,
        likes: mLikes,
        comments: mComments,
      });
    }
  }

  // Blog lookup map by slug for enriching Top Pages / fallback Categories / Tags
  const publishedBlogs = blogs.filter((b) => b.status === 'published');
  const blogBySlug = new Map<string, BlogPost>();
  for (const b of blogs) {
    if (b.slug) blogBySlug.set(b.slug.toLowerCase(), b);
  }

  // Top Pages
  let topPages = Object.entries(currAgg.pages)
    .map(([p, views]) => {
      const slugMatch = p.startsWith('/blog/') ? p.replace(/^\/blog\//, '').toLowerCase() : '';
      const matchedBlog = slugMatch ? blogBySlug.get(slugMatch) : undefined;
      const readableTitle =
        matchedBlog?.title ||
        currAgg.pageTitles[p] ||
        (p === '/' ? 'Home page / Archives' : p);
      return {
        path: p,
        title: readableTitle,
        slug: matchedBlog?.slug || slugMatch || undefined,
        category: matchedBlog?.category,
        views,
      };
    })
    .sort((a, b) => b.views - a.views)
    .slice(0, 15);

  // If no tracked pages yet for the period, fall back cleanly to blog all-time views on yearly/monthly?
  // Better: expose `hasTrackedData` flag and also provide `allTimeTopBlogs` so UI can show helpful context!
  const hasTrackedTraffic = currAgg.views > 0;

  // Top Locations
  const totalLocViews = Object.values(currAgg.countries).reduce((s, v) => s + v, 0);
  const topLocations = Object.entries(currAgg.countries)
    .map(([key, views]) => {
      const [code, name] = key.includes('|') ? key.split('|') : [key, key];
      return {
        code: code || 'UN',
        country: name || 'Unknown',
        views,
        percentage: totalLocViews > 0 ? Math.round((views / totalLocViews) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.views - a.views)
    .slice(0, 15);

  // Helper to sort platform breakdown maps
  const toBreakdownList = (map: Record<string, number>) => {
    const sum = Object.values(map).reduce((s, v) => s + v, 0);
    return Object.entries(map)
      .map(([name, views]) => ({
        name,
        views,
        percentage: sum > 0 ? Math.round((views / sum) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 10);
  };

  // Top Categories & Top Tags — strictly scoped to the selected timeframe so every panel stays in sync
  const catPostCounts: Record<string, number> = {};
  const tagPostCounts: Record<string, number> = {};

  for (const b of publishedBlogs) {
    const c = b.category || 'Uncategorized';
    catPostCounts[c] = (catPostCounts[c] || 0) + 1;

    for (const t of b.tags || []) {
      const cleanT = String(t).trim();
      if (!cleanT) continue;
      tagPostCounts[cleanT] = (tagPostCounts[cleanT] || 0) + 1;
    }
  }

  // Sum tracked category views for this exact period, plus General / Site Pages for non-article pages (/, /about, etc.)
  const trackedCatMap: Record<string, number> = { ...currAgg.categories };
  const trackedCatSum = Object.values(trackedCatMap).reduce((s, v) => s + v, 0);
  if (hasTrackedTraffic && currAgg.views > trackedCatSum) {
    trackedCatMap['General / Site Pages'] = currAgg.views - trackedCatSum;
  }

  const allCategoryNames = Array.from(
    new Set([...Object.keys(catPostCounts), ...Object.keys(trackedCatMap)])
  );

  const topCategories = hasTrackedTraffic
    ? allCategoryNames
        .map((category) => {
          const views = trackedCatMap[category] || 0;
          return {
            category,
            views,
            postsCount: catPostCounts[category] || 0,
            percentage: currAgg.views > 0 ? Math.round((views / currAgg.views) * 1000) / 10 : 0,
          };
        })
        .filter((c) => c.views > 0)
        .sort((a, b) => b.views - a.views || b.postsCount - a.postsCount)
    : [];

  const topTags = hasTrackedTraffic
    ? Object.entries(currAgg.tags)
        .map(([tag, views]) => ({
          tag,
          views,
          postsCount: tagPostCounts[tag] || 0,
        }))
        .filter((t) => t.views > 0)
        .sort((a, b) => b.views - a.views || b.postsCount - a.postsCount)
        .slice(0, 15)
    : [];

  // ==========================================================
  // SITE INSIGHTS (Year in Review, All-time, Popular Time/Day)
  // ==========================================================
  const yearsSet = new Set<number>([currentYear]);
  for (const b of publishedBlogs) {
    const yr = parseDate(b.publishedAt).getFullYear();
    if (!isNaN(yr) && yr > 2000 && yr <= currentYear + 1) yearsSet.add(yr);
  }
  for (const d of days) {
    const yr = Number((d.date || '').slice(0, 4));
    if (!isNaN(yr) && yr > 2000 && yr <= currentYear + 1) yearsSet.add(yr);
  }
  const availableYears = Array.from(yearsSet).sort((a, b) => b - a);

  const yearPosts = publishedBlogs.filter(
    (b) => parseDate(b.publishedAt).getFullYear() === selectedYear
  );
  const yearWords = yearPosts.reduce((sum, b) => sum + countWordsInHtml(b.content), 0);
  const yearPostSlugs = new Set(yearPosts.map((b) => (b.slug || '').toLowerCase()));
  const yearComments = comments.filter((c) => {
    const cYear = c.createdAt ? new Date(c.createdAt).getFullYear() : NaN;
    return cYear === selectedYear || yearPostSlugs.has((c.postSlug || '').toLowerCase());
  });
  const yearAnalyticsDays = days.filter((d) => d.date.startsWith(`${selectedYear}-`));
  const yearTrackedViews = yearAnalyticsDays.reduce((s, d) => s + (d.views || 0), 0);
  const yearTrackedLikes = yearAnalyticsDays.reduce((s, d) => s + (d.likes || 0), 0);
  const yearBlogLikes = yearPosts.reduce((s, b) => s + (b.likes || 0), 0);
  const yearBlogViews = yearPosts.reduce((s, b) => s + (b.views || 0), 0);
  const yearVisitorsSet = new Set<string>();
  for (const d of yearAnalyticsDays) {
    for (const v of d.visitorIds || []) yearVisitorsSet.add(v);
  }

  // All-time stats
  const allTimeTrackedViews = days.reduce((s, d) => s + (d.views || 0), 0);
  const allTimeBlogViews = blogs.reduce((s, b) => s + (b.views || 0), 0);
  const allTimeBlogLikes = blogs.reduce((s, b) => s + (b.likes || 0), 0);
  const allTimeVisitorsSet = new Set<string>();
  for (const d of days) {
    for (const v of d.visitorIds || []) allTimeVisitorsSet.add(v);
  }
  const allTimeWords = publishedBlogs.reduce((sum, b) => sum + countWordsInHtml(b.content), 0);

  // Most popular time (Best Day of Week & Best Hour of Day from all recorded days)
  const weekdayTotals: Record<string, number> = {
    Monday: 0,
    Tuesday: 0,
    Wednesday: 0,
    Thursday: 0,
    Friday: 0,
    Saturday: 0,
    Sunday: 0,
  };
  const hourTotals: Record<string, number> = {};
  let bestDayRecord: DailyAnalyticsRecord | null = null;

  for (const d of days) {
    const dt = new Date(`${d.date}T00:00:00Z`);
    const wd = dt.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
    weekdayTotals[wd] = (weekdayTotals[wd] || 0) + (d.views || 0);
    for (const [hr, cnt] of Object.entries(d.hours || {})) {
      hourTotals[hr] = (hourTotals[hr] || 0) + Number(cnt || 0);
    }
    if (!bestDayRecord || (d.views || 0) > (bestDayRecord.views || 0)) {
      bestDayRecord = d;
    }
  }

  const bestWeekdayEntry = Object.entries(weekdayTotals).sort((a, b) => b[1] - a[1])[0];
  const bestHourEntry = Object.entries(hourTotals).sort((a, b) => b[1] - a[1])[0];
  const bestDayPct =
    allTimeTrackedViews > 0 && bestWeekdayEntry
      ? Math.round((bestWeekdayEntry[1] / allTimeTrackedViews) * 100)
      : 0;
  const bestHourPct =
    allTimeTrackedViews > 0 && bestHourEntry
      ? Math.round((bestHourEntry[1] / allTimeTrackedViews) * 100)
      : 0;
  const bestHourNum = bestHourEntry ? Number(bestHourEntry[0]) : null;

  let mostPopularDay = null;
  if (bestDayRecord && bestDayRecord.views > 0) {
    const dt = new Date(`${bestDayRecord.date}T00:00:00Z`);
    mostPopularDay = {
      date: bestDayRecord.date,
      formattedDate: dt.toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      }),
      year: dt.getUTCFullYear(),
      views: bestDayRecord.views,
      pctOfTotal:
        allTimeTrackedViews > 0
          ? Math.round((bestDayRecord.views / allTimeTrackedViews) * 10000) / 100
          : 0,
    };
  }

  // ==========================================================
  // SUBSCRIBERS STATS
  // ==========================================================
  const activeSubs = subscribers.filter((s) => s.status !== 'unsubscribed');
  const nowMs = Date.now();
  const countSubsBeforeDays = (daysAgo: number) => {
    const cutoff = nowMs - daysAgo * 24 * 60 * 60 * 1000;
    return activeSubs.filter((s) => parseDate(s.subscribedAt).getTime() <= cutoff).length;
  };

  // Growth chart over last 30 days
  const growthSeries: Array<{ date: string; label: string; count: number }> = [];
  for (let i = 29; i >= 0; i--) {
    const dtStr = shiftDateStr(todayStr, -i);
    const parsed = new Date(`${dtStr}T23:59:59Z`);
    const endOfDayMs = parsed.getTime();
    const countOnDay = activeSubs.filter(
      (s) => parseDate(s.subscribedAt).getTime() <= endOfDayMs
    ).length;
    growthSeries.push({
      date: dtStr,
      label: parsed.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }),
      count: countOnDay,
    });
  }

  const latestSubscribers = [...activeSubs]
    .sort(
      (a, b) =>
        parseDate(b.subscribedAt).getTime() - parseDate(a.subscribedAt).getTime()
    )
    .slice(0, 10)
    .map((s) => ({
      id: s.id,
      name: s.name || s.email.split('@')[0],
      email: s.email,
      subscribedAt: s.subscribedAt,
      relativeTime: formatRelativeTime(s.subscribedAt),
    }));

  const campaignSummaries = campaigns.slice(0, 20).map((c) => {
    const denom = c.sentCount || c.recipientCount || 1;
    const uniqueOpens = Math.max(c.opens || 0, c.openedBy?.length || 0);
    const uniqueClicks = Math.max(c.clicks || 0, c.clickedBy?.length || 0);
    const effectiveOpens = c.openedBy && c.openedBy.length > 0 ? c.openedBy.length : c.opens || 0;
    const effectiveClicks =
      c.clickedBy && c.clickedBy.length > 0 ? c.clickedBy.length : c.clicks || 0;
    return {
      id: c.id,
      blogSlug: c.blogSlug,
      blogTitle: c.blogTitle,
      sentAt: c.sentAt,
      sentCount: c.sentCount,
      opens: effectiveOpens,
      totalOpens: uniqueOpens,
      openRate: c.sentCount > 0 ? Math.min(100, Math.round((effectiveOpens / denom) * 10000) / 100) : 0,
      clicks: effectiveClicks,
      totalClicks: uniqueClicks,
      clickRate: c.sentCount > 0 ? Math.min(100, Math.round((effectiveClicks / denom) * 10000) / 100) : 0,
      status: c.status,
    };
  });

  // All-time Top Blogs fallback when tracked range is empty
  const topBlogsAllTime = [...blogs]
    .sort((a, b) => (b.views || 0) - (a.views || 0))
    .slice(0, 10)
    .map((b) => ({
      id: b.id,
      slug: b.slug,
      title: b.title,
      category: b.category,
      coverImage: b.coverImage,
      views: b.views || 0,
      likes: b.likes || 0,
    }));

  return {
    range,
    todayStr,
    hasTrackedTraffic,
    period: {
      offset: periodOffset,
      label: periodLabel,
      startDate: periodStart,
      endDate: periodEnd,
      canGoNext: periodOffset > 0,
    },
    trafficSummary: {
      current: {
        views: currAgg.views,
        visitors: currAgg.visitors,
        likes: currAgg.likes,
        comments: currAgg.comments,
      },
      previous: {
        views: prevAgg.views,
        visitors: prevAgg.visitors,
        likes: prevAgg.likes,
        comments: prevAgg.comments,
      },
      series,
    },
    topPages,
    topBlogsAllTime,
    topLocations,
    topCategories,
    topTags,
    topPlatforms: {
      devices: toBreakdownList(currAgg.devices),
      os: toBreakdownList(currAgg.os),
      browsers: toBreakdownList(currAgg.browsers),
      referrers: toBreakdownList(currAgg.referrers),
    },
    insights: {
      availableYears,
      yearInReview: {
        year: selectedYear,
        posts: yearPosts.length,
        words: yearWords,
        likes: Math.max(yearBlogLikes, yearTrackedLikes),
        comments: yearComments.length,
        views: Math.max(yearBlogViews, yearTrackedViews),
        visitors: yearVisitorsSet.size,
      },
      allTime: {
        views: Math.max(allTimeBlogViews, allTimeTrackedViews),
        trackedViews: allTimeTrackedViews,
        visitors: allTimeVisitorsSet.size,
        posts: publishedBlogs.length,
        totalArticles: blogs.length,
        words: allTimeWords,
        likes: Math.max(allTimeBlogLikes, days.reduce((s, d) => s + (d.likes || 0), 0)),
        comments: comments.length,
      },
      mostPopularTime: {
        bestDay: bestWeekdayEntry && bestWeekdayEntry[1] > 0 ? bestWeekdayEntry[0] : null,
        bestDayPct,
        bestHour: bestHourNum,
        bestHourLabel: bestHourNum !== null ? formatHourLabel(bestHourNum) : null,
        bestHourPct,
      },
      mostPopularDay,
    },
    subscribers: {
      total: activeSubs.length,
      ago30: countSubsBeforeDays(30),
      ago60: countSubsBeforeDays(60),
      ago90: countSubsBeforeDays(90),
      growthSeries,
      latestSubscribers,
      campaigns: campaignSummaries,
    },
    recentComments: comments.slice(0, 10),
  };
}

export async function clearHomepageVisitsAsync(): Promise<{
  daysUpdated: number;
  viewsRemoved: number;
}> {
  if (isDynamoDBConfigured()) {
    return await removeHomepageVisitsFromDynamoDB();
  }

  const days = readLocalAnalyticsDays();
  let daysUpdated = 0;
  let viewsRemoved = 0;
  for (const day of days) {
    const homeViews = Number(day.pages?.['/'] || 0);
    if (homeViews <= 0) continue;
    day.views = Math.max(0, Number(day.views || 0) - homeViews);
    delete day.pages['/'];
    if (day.pageTitles) delete day.pageTitles['/'];
    if (day.views === 0) {
      day.visitorIds = [];
      day.countries = {};
      day.devices = {};
      day.os = {};
      day.browsers = {};
      day.referrers = {};
      day.hours = {};
    } else {
      if (Array.isArray(day.visitorIds) && day.visitorIds.length > day.views) {
        day.visitorIds = day.visitorIds.slice(0, day.views);
      }
      day.countries = scaleCountMapToTotal(day.countries, day.views);
      day.devices = scaleCountMapToTotal(day.devices, day.views);
      day.os = scaleCountMapToTotal(day.os, day.views);
      day.browsers = scaleCountMapToTotal(day.browsers, day.views);
      day.referrers = scaleCountMapToTotal(day.referrers, day.views);
      day.hours = scaleCountMapToTotal(day.hours, day.views);
    }
    viewsRemoved += homeViews;
    daysUpdated++;
  }
  if (daysUpdated > 0) writeLocalAnalyticsDays(days);
  return { daysUpdated, viewsRemoved };
}
