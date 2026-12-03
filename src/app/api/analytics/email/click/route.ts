import { NextResponse } from 'next/server';
import { recordEmailCampaignEventInDynamoDB } from '@/lib/dynamodb';
import { recordLocalEmailCampaignEvent } from '@/lib/analytics-service';

export const dynamic = 'force-dynamic';

function getSafeRedirectUrl(
  rawUrl: string | null,
  slug: string | null,
  fallbackOrigin: string
): string {
  const baseOrigin =
    fallbackOrigin.includes('localhost') || fallbackOrigin.includes('127.0.0.1')
      ? fallbackOrigin
      : 'https://themindupgrade.in';

  if (slug) {
    const cleanSlug = slug.replace(/[^a-zA-Z0-9_-]/g, '');
    if (cleanSlug) {
      return `${baseOrigin}/blog/${encodeURIComponent(cleanSlug)}`;
    }
  }

  if (!rawUrl) return baseOrigin;
  try {
    if (rawUrl.startsWith('/')) {
      return `${baseOrigin}${rawUrl}`;
    }
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'themindupgrade.in' ||
      host.endsWith('.themindupgrade.in') ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.amplifyapp.com')
    ) {
      return parsed.toString();
    }
  } catch {}
  return baseOrigin;
}

export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
  const { searchParams } = reqUrl;
  const campaignId = searchParams.get('c');
  const recipientHash = searchParams.get('r') || undefined;
  const slug = searchParams.get('slug');
  const rawTarget = searchParams.get('url');

  const safeTarget = getSafeRedirectUrl(rawTarget, slug, reqUrl.origin);

  if (campaignId) {
    await recordEmailCampaignEventInDynamoDB(campaignId, 'click', recipientHash).catch(() => {});
    recordLocalEmailCampaignEvent(campaignId, 'click', recipientHash);
  }

  return NextResponse.redirect(safeTarget, { status: 302 });
}
