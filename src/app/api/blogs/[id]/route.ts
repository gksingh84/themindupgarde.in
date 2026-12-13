import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import {
  getBlogsServerAsync,
  getBlogBySlugServerAsync,
  saveBlogServerAsync,
  deleteBlogServer,
} from '@/lib/blog-service';
import { BlogPost } from '@/types/blog';
import { formatDateDDMMYYYY } from '@/lib/date-utils';
import { applyDynamoCredsHeader } from '@/lib/dynamodb';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
  const { id } = await params;
  const decodedId = decodeURIComponent(id);
  const { searchParams } = new URL(request.url);
  const bypassCache = searchParams.has('t') || searchParams.get('fresh') === '1';
  const blog = await getBlogBySlugServerAsync(decodedId, { bypassCache });

  if (!blog) {
    return NextResponse.json({ error: 'Blog not found' }, { status: 404 });
  }

  return NextResponse.json(blog, {
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const { id } = await params;
    const decodedId = decodeURIComponent(id);
    const updates: Partial<BlogPost> = await request.json();
    const blogs = await getBlogsServerAsync(true);
    const index = blogs.findIndex((b) => b.id === decodedId || b.slug === decodedId);

    if (index === -1) {
      // If it doesn't exist, create it if minimum fields provided
      if (updates.title) {
        const newPost: BlogPost = {
          id,
          slug: updates.slug || `post-${Date.now()}`,
          title: updates.title,
          subtitle: updates.subtitle,
          excerpt: updates.excerpt || updates.subtitle || '',
          content: updates.content || '',
          category: updates.category || 'Personal Finance',
          subcategory: updates.subcategory,
          tags: updates.tags || [],
          coverImage: updates.coverImage || '/images/deep-work.svg',
          coverCaption: updates.coverCaption,
          publishedAt: updates.publishedAt ? formatDateDDMMYYYY(updates.publishedAt) : formatDateDDMMYYYY(new Date()),
          readTime: updates.readTime || '5 min read',
          status: updates.status || 'published',
          featured: Boolean(updates.featured),
          editorsPick: Boolean(updates.editorsPick),
          views: updates.views || 0,
          likes: updates.likes || 0,
          author: updates.author || {
            name: 'The Mind Upgrade Team',
            avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=MindUpgrade',
            role: 'Editorial Team',
          },
        };
        await saveBlogServerAsync(newPost);
        try {
          revalidatePath('/');
          revalidatePath('/admin');
        } catch {}
        return NextResponse.json(newPost);
      }
      return NextResponse.json({ error: 'Blog not found' }, { status: 404 });
    }

    const currentBlog = await getBlogBySlugServerAsync(decodedId, { bypassCache: true }) || blogs[index];
    const hasIncomingContent = typeof updates.content === 'string' && updates.content.trim() !== '';
    const finalContent: string = (hasIncomingContent && typeof updates.content === 'string')
      ? updates.content
      : (currentBlog?.content || blogs[index]?.content || '');

    let finalCoverImage = updates.coverImage !== undefined ? updates.coverImage : (currentBlog?.coverImage || blogs[index]?.coverImage);
    if ((!finalCoverImage || (finalCoverImage.startsWith('/api/blogs/') && finalCoverImage.endsWith('/cover'))) && currentBlog?.coverImage && !currentBlog.coverImage.startsWith('/api/blogs/')) {
      finalCoverImage = currentBlog.coverImage;
    }

    const updatedBlog: BlogPost = {
      ...blogs[index],
      ...updates,
      content: finalContent,
      coverImage: finalCoverImage || blogs[index]?.coverImage || '/images/deep-work.svg',
      excerpt: updates.excerpt !== undefined ? (updates.excerpt || updates.subtitle || '') : (updates.subtitle || blogs[index].excerpt || ''),
      publishedAt: updates.publishedAt ? formatDateDDMMYYYY(updates.publishedAt) : blogs[index].publishedAt,
      updatedAt: new Date().toISOString(),
    };

    await saveBlogServerAsync(updatedBlog);
    try {
      revalidatePath('/');
      revalidatePath('/categories');
      revalidatePath('/archive');
      revalidatePath('/bookmarks');
      revalidatePath('/sitemap.xml');
      revalidatePath('/admin');
      revalidatePath(`/blog/${updatedBlog.slug}`);
      revalidatePath(`/admin/edit/${updatedBlog.id}`);
    } catch {}
    return NextResponse.json(updatedBlog);
  } catch (err) {
    return NextResponse.json({ error: 'Failed to update blog', details: String(err) }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const { id } = await params;
    const decodedId = decodeURIComponent(id);
    const success = await deleteBlogServer(decodedId);
    try {
      revalidatePath('/');
      revalidatePath('/categories');
      revalidatePath('/archive');
      revalidatePath('/bookmarks');
      revalidatePath('/sitemap.xml');
      revalidatePath('/admin');
    } catch {}

    return NextResponse.json({
      success,
      message: 'Blog deleted successfully',
    });
  } catch (err) {
    return NextResponse.json({ error: 'Failed to delete blog', details: String(err) }, { status: 500 });
  }
}
