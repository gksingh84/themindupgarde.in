import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { getBlogByIdOrSlugFromDynamoDB, applyDynamoCredsHeader, isDynamoDBConfigured } from '@/lib/dynamodb';
import { getBlogBySlugServer } from '@/lib/blog-service';

export const dynamic = 'force-dynamic';

function getCategoryFallback(category?: string): string {
  const cat = (category || '').toLowerCase();
  if (cat.includes('insurance')) return '/images/insurance.svg';
  if (cat.includes('bank') || cat.includes('finance') || cat.includes('money') || cat.includes('wealth')) return '/images/banking.svg';
  if (cat.includes('psychology') || cat.includes('mind') || cat.includes('habit')) return '/images/mental-models.svg';
  if (cat.includes('deep-work') || cat.includes('productivity')) return '/images/deep-work.svg';
  return '/images/financial-independence.svg';
}

function serveStaticImage(relativePath: string): Response | null {
  try {
    const clean = relativePath.startsWith('/') ? relativePath.slice(1) : relativePath;
    const filePath = path.join(process.cwd(), 'public', clean);
    if (fs.existsSync(filePath)) {
      const buffer = fs.readFileSync(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType =
        ext === '.svg' ? 'image/svg+xml' :
        ext === '.webp' ? 'image/webp' :
        ext === '.png' ? 'image/png' :
        ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/jpeg';
      return new Response(buffer, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(buffer.length),
          'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        },
      });
    }
  } catch {}
  return null;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const { id } = await params;
    const decodedId = decodeURIComponent(id || '').trim();

    if (!decodedId) {
      const resp = serveStaticImage('/images/financial-independence.svg');
      if (resp) return resp;
      return NextResponse.redirect(new URL('https://themindupgrade.in/images/financial-independence.svg'), 302);
    }

    let blog = null;
    if (isDynamoDBConfigured()) {
      try {
        blog = await getBlogByIdOrSlugFromDynamoDB(decodedId);
      } catch (err) {
        console.warn('Cover route DynamoDB lookup notice:', err);
      }
    }

    if (!blog) {
      blog = getBlogBySlugServer(decodedId) || null;
    }

    const fallbackUrl = getCategoryFallback(blog?.category);
    let cover = (blog?.coverImage || '').trim();

    // Guard: Break self-referencing proxy loops
    if (!cover || (cover.startsWith('/api/blogs/') && cover.endsWith('/cover'))) {
      cover = fallbackUrl;
    }

    // 0. Check if a pre-rendered static WebP exists in public/images/covers
    if (blog?.slug) {
      const safeSlug = blog.slug.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-');
      const diskCover = serveStaticImage(`/images/covers/${safeSlug}.webp`);
      if (diskCover) return diskCover;
    }

    // 1. If base64 data URI, convert to binary stream
    if (cover.startsWith('data:')) {
      const match = cover.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        const contentType = match[1] || 'image/jpeg';
        const buffer = Buffer.from(match[2], 'base64');
        return new Response(buffer, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(buffer.length),
            'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
          },
        });
      }
    }

    // 2. If external absolute URL (https://...)
    if (cover.startsWith('http://') || cover.startsWith('https://')) {
      return NextResponse.redirect(new URL(cover), 302);
    }

    // 3. If relative path (/images/...), serve directly from local static assets
    if (cover.startsWith('/')) {
      const staticResp = serveStaticImage(cover);
      if (staticResp) return staticResp;
      const fallbackResp = serveStaticImage(fallbackUrl);
      if (fallbackResp) return fallbackResp;
      return NextResponse.redirect(new URL(`https://themindupgrade.in${fallbackUrl}`), 302);
    }

    // 4. Default fallback
    const fallbackResp = serveStaticImage(fallbackUrl);
    if (fallbackResp) return fallbackResp;
    return NextResponse.redirect(new URL(`https://themindupgrade.in${fallbackUrl}`), 302);
  } catch (error) {
    console.error('Error serving cover image:', error);
    const fallbackResp = serveStaticImage('/images/financial-independence.svg');
    if (fallbackResp) return fallbackResp;
    return NextResponse.redirect(new URL('https://themindupgrade.in/images/financial-independence.svg'), 302);
  }
}
