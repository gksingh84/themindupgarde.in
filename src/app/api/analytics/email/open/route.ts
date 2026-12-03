import { NextResponse } from 'next/server';
import { recordEmailCampaignEventInDynamoDB } from '@/lib/dynamodb';
import { recordLocalEmailCampaignEvent } from '@/lib/analytics-service';

// 1x1 transparent GIF buffer
const TRANSPARENT_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64'
);

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const campaignId = searchParams.get('c');
    const recipientHash = searchParams.get('r') || undefined;

    if (campaignId) {
      await recordEmailCampaignEventInDynamoDB(campaignId, 'open', recipientHash).catch(() => {});
      recordLocalEmailCampaignEvent(campaignId, 'open', recipientHash);
    }
  } catch {
    // Always return pixel even on tracking error
  }

  return new NextResponse(TRANSPARENT_GIF, {
    status: 200,
    headers: {
      'Content-Type': 'image/gif',
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    },
  });
}
