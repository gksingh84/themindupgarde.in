import React from 'react';
import { getBlogsServerAsync } from '@/lib/blog-service';
import { HomeClientView } from '@/components/HomeClientView';
import { BlogPost } from '@/types/blog';
import { parseDate } from '@/lib/date-utils';

export const dynamic = 'force-dynamic';

function stripContent(b: BlogPost): BlogPost {
  if (!b) return b;
  const { content, ...rest } = b;
  let coverImage = b.coverImage;
  if (coverImage && coverImage.startsWith('data:image')) {
    coverImage = `/api/blogs/${encodeURIComponent(b.id)}/cover`;
  }
  return {
    ...rest,
    coverImage,
    content: '',
  };
}

function selectAuthoritativeFeatured(publishedBlogs: BlogPost[]): BlogPost {
  const featuredCandidates = publishedBlogs.filter((b) => Boolean(b.featured));
  if (featuredCandidates.length > 0) {
    return [...featuredCandidates].sort((a, b) => {
      const updB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
      const updA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
      if (updB !== updA) return updB - updA;
      return parseDate(b.publishedAt).getTime() - parseDate(a.publishedAt).getTime();
    })[0];
  }
  return publishedBlogs[0];
}

export default async function HomePage() {
  const allBlogs = await getBlogsServerAsync(true);
  const publishedBlogs = allBlogs.filter((b) => b.status === 'published');

  // Featured post: authoritative featured story (most recently updated if multiple), or latest published article
  const featuredPost = selectAuthoritativeFeatured(publishedBlogs);
  const picked = publishedBlogs.filter((b) => Boolean(b.editorsPick));
  const editorsPicks = (
    picked.length > 0
      ? picked
      : publishedBlogs.filter((b) => b.id !== featuredPost?.id)
  ).slice(0, 4);
  const popularPosts = [...publishedBlogs]
    .sort((a, b) => (b.views || 0) - (a.views || 0))
    .slice(0, 5);

  return (
    <HomeClientView
      initialBlogs={publishedBlogs.map(stripContent)}
      featuredPost={stripContent(featuredPost)}
      editorsPicks={editorsPicks.map(stripContent)}
      popularPosts={popularPosts.map(stripContent)}
    />
  );
}
