import React, { cache } from 'react';
import { getBlogsServerAsync, getBlogBySlugServerAsync } from '@/lib/blog-service';
import { BlogPostClientView } from '@/components/BlogPostClientView';
import { BlogPost } from '@/types/blog';
import { resolvePublicCoverImage } from '@/lib/image-utils';

export const dynamic = 'force-dynamic';

const getCachedBlogBySlug = cache(async (slug: string) => {
  return getBlogBySlugServerAsync(slug, { bypassCache: true });
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = await getCachedBlogBySlug(slug);
  if (!post) {
    return {
      title: 'Publication Library | The Mind Upgrade',
      description: 'Explore curated insights, frameworks, and mental models on The Mind Upgrade.',
    };
  }

  const resolvedCover = resolvePublicCoverImage(post.coverImage, post.id, post.updatedAt, post.category);
  const coverUrl = resolvedCover.startsWith('/')
    ? `https://themindupgrade.in${resolvedCover}`
    : resolvedCover;

  return {
    title: `${post.title} | The Mind Upgrade`,
    description: post.excerpt,
    alternates: {
      canonical: `https://themindupgrade.in/blog/${post.slug}`,
    },
    openGraph: {
      title: post.title,
      description: post.excerpt,
      url: `https://themindupgrade.in/blog/${post.slug}`,
      images: [{ url: coverUrl }],
      type: 'article',
      publishedTime: post.publishedAt,
      authors: [post.author?.name || 'Gaurav Kumar Singh'],
    },
    twitter: {
      card: 'summary_large_image',
      title: post.title,
      description: post.excerpt,
      images: [coverUrl],
    },
  };
}

export default async function BlogPostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let post = (await getCachedBlogBySlug(slug)) || null;

  if (post) {
    post = {
      ...post,
      coverImage: resolvePublicCoverImage(post.coverImage, post.id, post.updatedAt, post.category),
    };
  }

  const allBlogs = (await getBlogsServerAsync(true))
    .filter((b) => b.status === 'published' && b.slug !== slug)
    .map((b) => ({
      ...b,
      content: '',
      coverImage: resolvePublicCoverImage(b.coverImage, b.id, b.updatedAt, b.category),
    }));
  let relatedPosts: BlogPost[] = [];
  if (post) {
    relatedPosts = allBlogs
      .filter((b) => b.category === post.category)
      .slice(0, 3);
    if (relatedPosts.length < 3) {
      const remaining = allBlogs.filter((b) => !relatedPosts.some((r) => r.id === b.id));
      relatedPosts.push(...remaining.slice(0, 3 - relatedPosts.length));
    }
  }

  const jsonLd = post
    ? {
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        headline: post.title,
        description: post.excerpt,
        image: post.coverImage && post.coverImage.startsWith('/')
          ? `https://themindupgrade.in${post.coverImage}`
          : post.coverImage,
        datePublished: post.publishedAt,
        author: {
          '@type': 'Person',
          name: post.author?.name || 'Gaurav Kumar Singh',
        },
        publisher: {
          '@type': 'Organization',
          name: 'The Mind Upgrade',
          logo: {
            '@type': 'ImageObject',
            url: 'https://themindupgrade.in/logo.png',
          },
        },
        mainEntityOfPage: {
          '@type': 'WebPage',
          '@id': `https://themindupgrade.in/blog/${post.slug}`,
        },
      }
    : null;

  return (
    <>
      {jsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      )}
      <BlogPostClientView
        post={post}
        slug={slug}
        relatedPosts={relatedPosts}
      />
    </>
  );
}
