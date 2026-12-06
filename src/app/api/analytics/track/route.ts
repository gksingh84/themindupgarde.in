import { NextResponse } from 'next/server';
import { applyDynamoCredsHeader } from '@/lib/dynamodb';
import { getBlogBySlugServerAsync } from '@/lib/blog-service';
import { detectVisitorCountry, trackPageViewAsync } from '@/lib/analytics-service';

const BOT_UA_REGEX = /bot|crawler|spider|slurp|mediapartners|facebookexternalhit|bingpreview|lighthouse|headlesschrome/i;

function isLocalHostRequest(headers: Headers): boolean {
  const host = (headers.get('host') || '').toLowerCase();
  const origin = (headers.get('origin') || '').toLowerCase();
  return (
    host.startsWith('localhost') ||
    host.startsWith('127.0.0.1') ||
    host.startsWith('[::1]') ||
    origin.includes('://localhost') ||
    origin.includes('://127.0.0.1')
  );
}

function hasOwnerIgnoreCookie(headers: Headers): boolean {
  const cookieHeader = headers.get('cookie') || '';
  return cookieHeader.split(';').some((c) => c.trim().startsWith('tmu_ignore_analytics=1'));
}

export async function POST(request: Request) {
  try {
    if (isLocalHostRequest(request.headers)) {
      return NextResponse.json({ success: true, skipped: 'localhost' });
    }
    if (hasOwnerIgnoreCookie(request.headers)) {
      return NextResponse.json({ success: true, skipped: 'owner_excluded' });
    }
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const ua = request.headers.get('user-agent') || '';
    if (BOT_UA_REGEX.test(ua)) {
      return NextResponse.json({ success: true, skipped: 'bot' });
    }

    const body = await request.json();
    const rawPath = String(body.path || '/').split('?')[0].trim() || '/';

    // Skip tracking admin or api routes
    if (rawPath.startsWith('/admin') || rawPath.startsWith('/api')) {
      return NextResponse.json({ success: true, skipped: 'admin' });
    }

    const country = await detectVisitorCountry(
      request.headers,
      typeof body.timezone === 'string' ? body.timezone : undefined
    );

    let category = typeof body.category === 'string' ? body.category.trim() : '';
    let tags: string[] = Array.isArray(body.tags) ? body.tags : [];
    let resolvedTitle = typeof body.title === 'string' ? body.title.trim() : '';

    // Enrich blog article metadata when visiting /blog/[slug]
    if (rawPath.startsWith('/blog/')) {
      const slug = decodeURIComponent(rawPath.replace(/^\/blog\//, '').split('/')[0] || '');
      if (slug) {
        const post = await getBlogBySlugServerAsync(slug).catch(() => undefined);
        if (post) {
          category = post.category || category;
          tags = Array.isArray(post.tags) ? post.tags : tags;
          resolvedTitle = post.title || resolvedTitle;
        }
      }
    } else if (rawPath.startsWith('/categories/')) {
      const catSlug = decodeURIComponent(rawPath.replace(/^\/categories\//, '').split('/')[0] || '');
      if (catSlug && !resolvedTitle) {
        resolvedTitle = `Category: ${catSlug}`;
      }
    }

    await trackPageViewAsync({
      path: rawPath,
      title: resolvedTitle,
      visitorId: typeof body.visitorId === 'string' ? body.visitorId : undefined,
      countryKey: country.key,
      device: typeof body.device === 'string' ? body.device : 'Desktop',
      os: typeof body.os === 'string' ? body.os : 'Other',
      browser: typeof body.browser === 'string' ? body.browser : 'Other',
      referrer: typeof body.referrer === 'string' ? body.referrer : 'Direct',
      category: category || undefined,
      tags,
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json(
      { error: 'Failed to track page view', details: String(err) },
      { status: 500 }
    );
  }
}
