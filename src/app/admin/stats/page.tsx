import React from 'react';
import { getBlogsServerAsync } from '@/lib/blog-service';
import { getAnalyticsSummaryAsync } from '@/lib/analytics-service';
import { AdminStatsClient } from '@/components/AdminStatsClient';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Stats & Insights | The Mind Upgrade Admin',
  description:
    'View WordPress-grade traffic analytics, top pages, reader locations, categories, tags, platforms, site insights, and subscriber campaign metrics.',
};

export default async function AdminStatsPage() {
  const [blogs, initialSummary] = await Promise.all([
    getBlogsServerAsync(),
    getAnalyticsSummaryAsync('weekly').catch(() => null),
  ]);
  return <AdminStatsClient initialBlogs={blogs} initialSummary={initialSummary} />;
}
