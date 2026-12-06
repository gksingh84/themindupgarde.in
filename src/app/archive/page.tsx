import React from 'react';
import { getBlogsServerAsync } from '@/lib/blog-service';
import { BlogPost } from '@/types/blog';
import { ArchiveClientView } from '@/components/ArchiveClientView';
import { parseDate } from '@/lib/date-utils';

export const metadata = {
  title: 'Article Archive | The Mind Upgrade',
  description: 'Chronological archive of all articles published on The Mind Upgrade.',
};

export const revalidate = 300;

export default async function ArchivePage() {
  const blogs = (await getBlogsServerAsync())
    .filter((b) => b.status === 'published')
    .map((b) => ({
      ...b,
      content: '',
      coverImage:
        b.coverImage && b.coverImage.startsWith('data:image')
          ? `/api/blogs/${encodeURIComponent(b.id)}/cover`
          : b.coverImage,
    }));

  // Group blogs by Month & Year
  const grouped: Record<string, BlogPost[]> = {};

  blogs.forEach((b) => {
    const date = parseDate(b.publishedAt);
    const monthYear = isNaN(date.getTime())
      ? 'Archive'
      : date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    if (!grouped[monthYear]) {
      grouped[monthYear] = [];
    }
    grouped[monthYear].push(b);
  });

  return <ArchiveClientView grouped={grouped} totalCount={blogs.length} initialBlogs={blogs} />;
}
