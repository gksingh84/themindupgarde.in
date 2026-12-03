import { NextResponse } from 'next/server';
import { incrementBlogViewsAsync } from '@/lib/blog-service';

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

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (isLocalHostRequest(request.headers)) {
      return NextResponse.json({ success: true, skipped: 'localhost' });
    }
    const { id } = await params;
    const blog = await incrementBlogViewsAsync(id);

    if (!blog) {
      return NextResponse.json({ error: 'Blog not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, views: blog.views });
  } catch (err) {
    return NextResponse.json({ error: 'Failed to increment view count', details: String(err) }, { status: 500 });
  }
}
