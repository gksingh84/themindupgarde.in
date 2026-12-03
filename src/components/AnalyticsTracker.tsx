'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { ClientStorage } from '@/lib/client-storage';

function getOrCreateVisitorId(): string {
  if (typeof window === 'undefined') return '';
  try {
    let vid = localStorage.getItem('tmu_visitor_id');
    if (!vid) {
      vid =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
          : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem('tmu_visitor_id', vid);
    }
    return vid;
  } catch {
    return '';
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
    if (pathname.startsWith('/admin') || pathname.startsWith('/api')) return;
    if (ClientStorage.shouldSkipAnalyticsTracking()) return;

    const now = Date.now();
    // Guard against React StrictMode duplicate mount or instant double-fires within 4 seconds
    if (
      lastTrackedRef.current &&
      lastTrackedRef.current.path === pathname &&
      now - lastTrackedRef.current.time < 4000
    ) {
      return;
    }
    lastTrackedRef.current = { path: pathname, time: now };

    const timer = setTimeout(() => {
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
    }, 350);

    return () => clearTimeout(timer);
  }, [pathname]);

  return null;
}
