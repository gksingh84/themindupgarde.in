import { NextResponse } from 'next/server';
import { applyDynamoCredsHeader } from '@/lib/dynamodb';
import { getAnalyticsSummaryAsync, StatsRange } from '@/lib/analytics-service';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const { searchParams } = new URL(request.url);
    const rangeParam = searchParams.get('range') || 'weekly';
    const range: StatsRange = ['daily', 'weekly', 'monthly', 'yearly'].includes(rangeParam)
      ? (rangeParam as StatsRange)
      : 'weekly';

    const yearParam = searchParams.get('year');
    const year = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : undefined;
    const offsetParam = Number(searchParams.get('offset') || 0);
    const offset = Number.isFinite(offsetParam) && offsetParam >= 0 ? Math.floor(offsetParam) : 0;
    // Admin stats dashboard should always reflect latest DynamoDB views/visitors across Lambda containers
    const bypassCache = searchParams.get('cached') !== '1';

    const summary = await getAnalyticsSummaryAsync(range, year, bypassCache, offset);
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      { error: 'Failed to compute analytics summary', details: String(err) },
      { status: 500 }
    );
  }
}
