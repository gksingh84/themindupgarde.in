'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { ClientStorage } from '@/lib/client-storage';

function getOrCreateVisitorId(): string {
  if (typeof window === 'undefined') return '';
  const generateId = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

  try {
    let vid = localStorage.getItem('tmu_visitor_id');
    if (!vid) {
      vid = generateId();
      localStorage.setItem('tmu_visitor_id', vid);
    }
    return vid;
  } catch {
    try {
      let svid = sessionStorage.getItem('tmu_visitor_id');
      if (!svid) {
        svid = generateId();
        sessionStorage.setItem('tmu_visitor_id', svid);
      }
      return svid;
    } catch {
      return generateId();
    }
  }
}

function parseClientPlatform() {
  if (typeof navigator === 'undefined') {
    return { device: 'Desktop', os: 'Other', browser: 'Other' };
  }
  const ua = navigator.userAgent || '';

  let device = 'Desktop';
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    device = 'Tablet';
  } else if (/Mobile|iPhone|iPod|Android|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    device = 'Mobile';
  }

  let os = 'Other';
  if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Other';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';

  return { device, os, browser };
}

function parseReferrerSource(): string {
  if (typeof document === 'undefined' || !document.referrer) return 'Direct';
  try {
    const refUrl = new URL(document.referrer);
    const host = refUrl.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || host === window.location.hostname.toLowerCase().replace(/^www\./, '')) {
      return 'Direct';
    }
    if (host.includes('google.')) return 'Google Search';
    if (host.includes('bing.')) return 'Bing Search';
    if (host.includes('duckduckgo.')) return 'DuckDuckGo';
    if (host.includes('facebook.') || host.includes('fb.')) return 'Facebook';
    if (host.includes('instagram.')) return 'Instagram';
    if (host.includes('linkedin.')) return 'LinkedIn';
    if (host.includes('t.co') || host.includes('twitter.') || host.includes('x.com')) return 'X / Twitter';
    if (host.includes('youtube.') || host.includes('youtu.be')) return 'YouTube';
    if (host.includes('whatsapp.')) return 'WhatsApp';
    return host;
  } catch {
    return 'Direct';
  }
}

export function AnalyticsTracker() {
  const pathname = usePathname();
  const lastTrackedRef = useRef<{ path: string; time: number } | null>(null);

  useEffect(() => {
    if (!pathname) return;

    // Allow one-tap owner/iPhone device exclusion via ?notrack=1 or ?owner=1
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('notrack') === '1' || sp.get('owner') === '1') {
        ClientStorage.setTrackingExcluded(true);
        sp.delete('notrack');
        sp.delete('owner');
        const nextUrl = `${pathname}${sp.toString() ? `?${sp.toString()}` : ''}${window.location.hash || ''}`;
        window.history.replaceState({}, '', nextUrl);
        return;
      }
      if (pathname.startsWith('/admin') && ClientStorage.isAdminAuthenticated()) {
        if (localStorage.getItem('tmu_exclude_tracking') === null) {
          ClientStorage.setTrackingExcluded(true);
        }
      }
    } catch {}

    if (pathname.startsWith('/admin') || pathname.startsWith('/api')) return;
    if (ClientStorage.shouldSkipAnalyticsTracking()) return;

    const now = Date.now();
    // Guard against React StrictMode duplicate mount within 4 seconds
    if (
      lastTrackedRef.current &&
      lastTrackedRef.current.path === pathname &&
      now - lastTrackedRef.current.time < 4000
    ) {
      return;
    }

    // Check session deduplication BEFORE scheduling, but only record timestamp when tracking actually fires
    try {
      const rawSession = sessionStorage.getItem('tmu_recent_views');
      const recentMap: Record<string, number> = rawSession ? JSON.parse(rawSession) : {};
      const lastPathTime = Number(recentMap[pathname] || 0);
      if (lastPathTime && now - lastPathTime < 30 * 60 * 1000) {
        return;
      }
    } catch {}

    const timer = setTimeout(() => {
      const firedAt = Date.now();
      // Re-verify 4s StrictMode and 30-min session dedup right as we fire so cancelled timers never poison dedup
      if (
        lastTrackedRef.current &&
        lastTrackedRef.current.path === pathname &&
        firedAt - lastTrackedRef.current.time < 4000
      ) {
        return;
      }
      try {
        const rawSession = sessionStorage.getItem('tmu_recent_views');
        const recentMap: Record<string, number> = rawSession ? JSON.parse(rawSession) : {};
        const lastPathTime = Number(recentMap[pathname] || 0);
        if (lastPathTime && firedAt - lastPathTime < 30 * 60 * 1000) {
          return;
        }
        recentMap[pathname] = firedAt;
        sessionStorage.setItem('tmu_recent_views', JSON.stringify(recentMap));
      } catch {}

      lastTrackedRef.current = { path: pathname, time: firedAt };

      const visitorId = getOrCreateVisitorId();
      const { device, os, browser } = parseClientPlatform();
      const referrer = parseReferrerSource();
      const rawTitle = (document.title || '')
        .replace(/\s*\|\s*The Mind Upgrade\s*$/i, '')
        .trim();
      let timezone = '';
      try {
        timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      } catch {}

      const payload = JSON.stringify({
        path: pathname,
        title: rawTitle || pathname,
        visitorId,
        device,
        os,
        browser,
        referrer,
        timezone,
      });

      fetch('/api/analytics/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    }, 150);

    return () => clearTimeout(timer);
  }, [pathname]);

  return null;
}
