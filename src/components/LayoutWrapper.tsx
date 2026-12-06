'use client';

import React, { useState, useEffect } from 'react';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SearchModal } from '@/components/SearchModal';
import { AnalyticsTracker } from '@/components/AnalyticsTracker';
import { BlogPost } from '@/types/blog';
import initialBlogs from '@/data/blogs.json';

export function LayoutWrapper({ children }: { children: React.ReactNode }) {
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [posts, setPosts] = useState<BlogPost[]>(initialBlogs as BlogPost[]);
  const [hasLoadedSearchPosts, setHasLoadedSearchPosts] = useState(false);

  // Lazy-fetch live blogs only when the user opens the Search modal
  useEffect(() => {
    if (!isSearchOpen || hasLoadedSearchPosts) return;
    setHasLoadedSearchPosts(true);
    fetch('/api/blogs')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data) && data.length > 0) {
          setPosts(data);
        }
      })
      .catch(() => {});
  }, [isSearchOpen, hasLoadedSearchPosts]);

  return (
    <>
      <AnalyticsTracker />
      <Header onSearchClick={() => setIsSearchOpen(true)} />
      <main className="flex-1">{children}</main>
      <Footer />
      <SearchModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        posts={posts}
      />
    </>
  );
}
