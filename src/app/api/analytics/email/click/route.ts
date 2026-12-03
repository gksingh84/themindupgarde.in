import { NextResponse } from 'next/server';
import { recordEmailCampaignEventInDynamoDB } from '@/lib/dynamodb';
import { recordLocalEmailCampaignEvent } from '@/lib/analytics-service';

export const dynamic = 'force-dynamic';

function getSafeRedirectUrl(rawUrl: string | null, fallbackOrigin: string): string {
  if (!rawUrl) return fallbackOrigin;
  try {
    if (rawUrl.startsWith('/')) {
      return `${fallbackOrigin}${rawUrl}`;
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
  return fallbackOrigin;
}

export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
  const { searchParams } = reqUrl;
  const campaignId = searchParams.get('c');
  const recipientHash = searchParams.get('r') || undefined;
  const rawTarget = searchParams.get('url');

  const safeTarget = getSafeRedirectUrl(rawTarget, reqUrl.origin);

  if (campaignId) {
    await recordEmailCampaignEventInDynamoDB(campaignId, 'click', recipientHash).catch(() => {});
    recordLocalEmailCampaignEvent(campaignId, 'click', recipientHash);
  }

  return NextResponse.redirect(safeTarget, { status: 302 });
}
