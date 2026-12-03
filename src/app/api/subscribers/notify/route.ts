import { NextResponse } from 'next/server';
import { getSubscribersServerAsync } from '@/lib/subscriber-service';
import { sendSubscriberNewsletterCampaign } from '@/lib/notification-service';
import { applyDynamoCredsHeader } from '@/lib/dynamodb';

export async function POST(request: Request) {
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const { blogId, blogTitle, blogSlug, excerpt, authorName } = await request.json();

    if (!blogTitle || !blogSlug) {
      return NextResponse.json(
        { error: 'blogTitle and blogSlug are required' },
        { status: 400 }
      );
    }

    const subscribers = await getSubscribersServerAsync();
    const origin = new URL(request.url).origin;

    const result = await sendSubscriberNewsletterCampaign({
      blogId,
      blogTitle,
      blogSlug,
      excerpt,
      authorName,
      subscribers,
      origin,
    });

    return NextResponse.json({
      success: result.sentCount > 0 || result.campaign.recipientCount === 0,
      smtpConfigured: result.smtpConfigured,
      campaignId: result.campaign.id,
      sentCount: result.sentCount,
      failedCount: result.failedCount,
      recipientCount: result.campaign.recipientCount,
      error: result.error || null,
      message: result.smtpConfigured
        ? `Sent newsletter to ${result.sentCount} of ${result.campaign.recipientCount} active subscribers.`
        : `Logged campaign for ${result.campaign.recipientCount} subscribers (configure SMTP Password in Email Alerts to send live emails).`,
    });
  } catch (err) {
    return NextResponse.json(
      { error: 'Failed to send subscriber notifications', details: String(err) },
      { status: 500 }
    );
  }
}
