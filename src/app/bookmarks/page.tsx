import React from 'react';
import { getBlogsServerAsync } from '@/lib/blog-service';
import { BookmarksClientView } from '@/components/BookmarksClientView';
import { resolvePublicCoverImage } from '@/lib/image-utils';

export const metadata = {
  title: 'Saved Articles & Reading List | The Mind Upgrade',
  description: 'Your privately saved articles and bookmarked reading list on The Mind Upgrade.',
};

export const revalidate = 300;

export default async function BookmarksPage() {
  const allBlogs = (await getBlogsServerAsync())
    .filter((b) => b.status === 'published')
    .map((b) => ({
      ...b,
      content: '',
      coverImage: resolvePublicCoverImage(b.coverImage, b.id, b.updatedAt, b.category),
    }));
  return <BookmarksClientView initialBlogs={allBlogs} />;
}
