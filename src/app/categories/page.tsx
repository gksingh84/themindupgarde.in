import React from 'react';
import { CATEGORIES } from '@/data/categories';
import { getBlogsServerAsync } from '@/lib/blog-service';
import { CategoriesIndexClientView } from '@/components/CategoriesIndexClientView';

export const metadata = {
  title: 'Content Domains | The Mind Upgrade',
  description: 'Explore curated articles in Personal Finance, Insurance, Psychology, Artificial Intelligence, and Practical Everyday Knowledge.',
};

export const revalidate = 300;

export default async function CategoriesPage() {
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

  return <CategoriesIndexClientView categories={CATEGORIES} initialBlogs={blogs} />;
}
