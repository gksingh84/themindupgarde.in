import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { getBlogByIdOrSlugFromDynamoDB, applyDynamoCredsHeader, isDynamoDBConfigured } from '@/lib/dynamodb';
import { getBlogBySlugServer } from '@/lib/blog-service';
import { getCategoryFallbackImage, isCoverProxyUrl } from '@/lib/image-utils';

export const dynamic = 'force-dynamic';

function buildCacheControl(hasVersionParam: boolean): string {
  return hasVersionParam
    ? 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800'
    : 'public, max-age=60, s-maxage=60, stale-while-revalidate=300';
}

function serveStaticImage(relativePath: string, hasVersionParam: boolean): Response | null {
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
          'Cache-Control': buildCacheControl(hasVersionParam),
        },
      });
    }
  } catch {}
  return null;
}

function redirectRelativeAsset(assetPath: string, requestUrl: string): NextResponse {
  try {
    const reqOrigin = new URL(requestUrl).origin;
    const base = reqOrigin && !reqOrigin.includes('localhost') ? reqOrigin : 'https://themindupgrade.in';
    return NextResponse.redirect(new URL(assetPath, base), 302);
  } catch {
    return NextResponse.redirect(new URL(`https://themindupgrade.in${assetPath}`), 302);
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const hasVersionParam = new URL(request.url).searchParams.has('v');
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const { id } = await params;
    const decodedId = decodeURIComponent(id || '').trim();

    if (!decodedId) {
      const resp = serveStaticImage('/images/financial-independence.svg', hasVersionParam);
      if (resp) return resp;
      return redirectRelativeAsset('/images/financial-independence.svg', request.url);
    }

    let blog = null;
    if (isDynamoDBConfigured()) {
      try {
        blog = await getBlogByIdOrSlugFromDynamoDB(decodedId, { bypassCache: true });
      } catch (err) {
        console.warn('Cover route DynamoDB lookup notice:', err);
      }
    }

    if (!blog) {
      blog = getBlogBySlugServer(decodedId) || null;
    }

    const fallbackUrl = getCategoryFallbackImage(blog?.category);
    let cover = (blog?.coverImage || '').trim();

    // Guard: Break self-referencing proxy loops (e.g. if DB stores /api/blogs/[id]/cover?v=...)
    if (!cover || isCoverProxyUrl(cover)) {
      const local = getBlogBySlugServer(decodedId) || (blog?.slug ? getBlogBySlugServer(blog.slug) : undefined);
      if (local && local.coverImage && !isCoverProxyUrl(local.coverImage)) {
        cover = local.coverImage;
      } else {
        cover = '';
      }
    }

    // 1. Prioritize live base64 data URI from DynamoDB so newly uploaded covers take effect immediately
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
            'Cache-Control': buildCacheControl(hasVersionParam),
          },
        });
      }
    }

    // 2. Fallback to pre-rendered static WebP in public/images/covers if present on disk
    if (blog?.slug) {
      const safeSlug = blog.slug.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-');
      const diskCover = serveStaticImage(`/images/covers/${safeSlug}.webp`, hasVersionParam);
      if (diskCover) return diskCover;
    }

    // 3. If external absolute URL (https:// or http://)
    if (cover.startsWith('http://') || cover.startsWith('https://')) {
      return NextResponse.redirect(new URL(cover), 302);
    }

    // 4. If relative path (/images/...), serve directly from local static assets or redirect to origin asset URL
    if (cover.startsWith('/')) {
      const staticResp = serveStaticImage(cover, hasVersionParam);
      if (staticResp) return staticResp;
      return redirectRelativeAsset(cover, request.url);
    }

    // 5. Default category fallback
    const fallbackResp = serveStaticImage(fallbackUrl, hasVersionParam);
    if (fallbackResp) return fallbackResp;
    return redirectRelativeAsset(fallbackUrl, request.url);
  } catch (error) {
    console.error('Error serving cover image:', error);
    const fallbackResp = serveStaticImage('/images/financial-independence.svg', hasVersionParam);
    if (fallbackResp) return fallbackResp;
    return redirectRelativeAsset('/images/financial-independence.svg', request.url);
  }
}
