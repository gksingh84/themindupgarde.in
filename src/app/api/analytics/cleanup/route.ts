import { NextResponse } from 'next/server';
import { applyDynamoCredsHeader } from '@/lib/dynamodb';
import { clearHomepageVisitsAsync } from '@/lib/analytics-service';

export async function POST(request: Request) {
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const body = await request.json().catch(() => ({}));

    if (body?.action === 'clear_homepage') {
      const result = await clearHomepageVisitsAsync();
      return NextResponse.json({
        success: true,
        ...result,
        message: `Removed ${result.viewsRemoved} Homepage (/) views across ${result.daysUpdated} day(s).`,
      });
    }

    return NextResponse.json({ error: 'Unsupported cleanup action' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: 'Failed to clean up analytics', details: String(err) },
      { status: 500 }
    );
  }
}
