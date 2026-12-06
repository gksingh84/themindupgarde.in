import { BlogPost, Comment } from '@/types/blog';
import initialBlogs from '@/data/blogs.json';

const BOOKMARKS_KEY = 'tmu_bookmarks';
const LIKES_KEY = 'tmu_likes';
const ADMIN_AUTH_KEY = 'tmu_admin_auth';
const DELETED_BLOGS_KEY = 'tmu_deleted_blog_ids';
const CUSTOM_BLOGS_KEY = 'tmu_custom_blogs';

export const PERMANENT_DELETED_BLOG_IDS = [
  '2',
  '3',
  '4',
  '5',
  '7',
  '50',
  'ultimate-guide-health-insurance-india',
  'anatomy-high-leverage-second-order-thinking',
  'rbi-monetary-policy-repo-rate-inflation-guide',
  'psychology-supermarket-layouts-dark-patterns',
  'pure-term-life-insurance-vs-endowment-ulip',
  'budget-2025-26-explained-simply-more-money-in-your-pocket',
];

export const ClientStorage = {
  // Bookmarks
  getBookmarks(): string[] {
    if (typeof window === 'undefined') return [];
    try {
      const data = localStorage.getItem(BOOKMARKS_KEY);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  },
  toggleBookmark(slug: string): boolean {
    if (typeof window === 'undefined') return false;
    const bookmarks = this.getBookmarks();
    const index = bookmarks.indexOf(slug);
    let isBookmarked = false;
    if (index > -1) {
      bookmarks.splice(index, 1);
    } else {
      bookmarks.push(slug);
      isBookmarked = true;
    }
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(bookmarks));
    try {
      window.dispatchEvent(new Event('tmu_bookmarks_updated'));
    } catch {}
    return isBookmarked;
  },
  clearAllBookmarks(): void {
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem(BOOKMARKS_KEY);
      window.dispatchEvent(new Event('tmu_bookmarks_updated'));
    } catch {}
  },
  isBookmarked(slug: string): boolean {
    return this.getBookmarks().includes(slug);
  },

  // Liked Posts
  getLikedPosts(): string[] {
    if (typeof window === 'undefined') return [];
    try {
      const data = localStorage.getItem(LIKES_KEY);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  },
  addLikedPost(slug: string): boolean {
    if (typeof window === 'undefined') return false;
    const liked = this.getLikedPosts();
    if (!liked.includes(slug)) {
      liked.push(slug);
      localStorage.setItem(LIKES_KEY, JSON.stringify(liked));
      return true;
    }
    return false;
  },
  removeLikedPost(slug: string): boolean {
    if (typeof window === 'undefined') return false;
    const liked = this.getLikedPosts();
    const index = liked.indexOf(slug);
    if (index > -1) {
      liked.splice(index, 1);
      localStorage.setItem(LIKES_KEY, JSON.stringify(liked));
      return true;
    }
    return false;
  },
  isLiked(slug: string): boolean {
    return this.getLikedPosts().includes(slug);
  },

  // Admin Auth Session
  isAdminAuthenticated(): boolean {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(ADMIN_AUTH_KEY) === 'true';
  },
  setAdminAuthenticated(auth: boolean): void {
    if (typeof window === 'undefined') return;
    if (auth) {
      localStorage.setItem(ADMIN_AUTH_KEY, 'true');
      // Automatically exclude admin/developer device (localStorage + 10-year cookie)
      this.setTrackingExcluded(true);
    } else {
      localStorage.removeItem(ADMIN_AUTH_KEY);
    }
  },
  isTrackingExcluded(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      if (localStorage.getItem('tmu_exclude_tracking') === 'true') return true;
      if (document.cookie.split(';').some((c) => c.trim().startsWith('tmu_ignore_analytics=1'))) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  },
  setTrackingExcluded(excluded: boolean): void {
    if (typeof window === 'undefined') return;
    try {
      if (excluded) {
        localStorage.setItem('tmu_exclude_tracking', 'true');
        document.cookie = 'tmu_ignore_analytics=1; max-age=315360000; path=/; SameSite=Lax';
      } else {
        localStorage.setItem('tmu_exclude_tracking', 'false');
        document.cookie = 'tmu_ignore_analytics=0; max-age=0; path=/; SameSite=Lax';
      }
    } catch {}
  },
  shouldSkipAnalyticsTracking(): boolean {
    if (typeof window === 'undefined') return true;
    const host = (window.location.hostname || '').toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local')
    ) {
      return true;
    }
    try {
      const explicit = localStorage.getItem('tmu_exclude_tracking');
      if (explicit === 'false') return false;
      if (explicit === 'true') return true;
      if (document.cookie.split(';').some((c) => c.trim().startsWith('tmu_ignore_analytics=1'))) {
        return true;
      }
    } catch {}
    if (this.isAdminAuthenticated()) return true;
    return false;
  },
  getCustomAdminPassword(): string {
    if (typeof window === 'undefined') return '';
    const stored = localStorage.getItem('tmu_custom_admin_password') || '';
    if (stored === 'mindupgrade@7531' || stored === 'admin123' || stored === 'adminpassword@7531') {
      localStorage.removeItem('tmu_custom_admin_password');
      return '';
    }
    return stored;
  },
  setCustomAdminPassword(password: string): void {
    if (typeof window === 'undefined') return;
    if (
      password &&
      password !== 'mindupgrade@7531' &&
      password !== 'admin123' &&
      password !== 'adminpassword@7531'
    ) {
      localStorage.setItem('tmu_custom_admin_password', password);
    } else {
      localStorage.removeItem('tmu_custom_admin_password');
    }
  },
  validateAdminPassword(entered: string): boolean {
    if (!entered) return false;
    const trimmed = entered.trim();
    if (trimmed === 'mindupgrade@7531' || trimmed === 'admin123') return false;
    const custom = this.getCustomAdminPassword();
    // If a custom password is saved on this browser, NEVER accept the default password
    if (custom) {
      return trimmed === custom;
    }
    if (trimmed === 'adminpassword@7531') return true;
    if (process.env.NEXT_PUBLIC_ADMIN_PASSWORD && trimmed === process.env.NEXT_PUBLIC_ADMIN_PASSWORD) return true;
    return false;
  },

  // Deleted Blogs Persistence
  getDeletedBlogIds(): string[] {
    const defaults = [...PERMANENT_DELETED_BLOG_IDS];
    if (typeof window === 'undefined') return defaults;
    try {
      const data = localStorage.getItem(DELETED_BLOGS_KEY);
      const userDeleted = data ? JSON.parse(data) : [];
      return Array.from(new Set([...defaults, ...(Array.isArray(userDeleted) ? userDeleted : [])]));
    } catch {
      return defaults;
    }
  },
  markBlogDeleted(idOrSlug: string): void {
    if (typeof window === 'undefined') return;
    const deleted = this.getDeletedBlogIds();
    if (!deleted.includes(idOrSlug)) {
      deleted.push(idOrSlug);
      localStorage.setItem(DELETED_BLOGS_KEY, JSON.stringify(deleted));
    }
    // Also remove from custom blogs if it was there
    const custom = this.getCustomBlogs();
    if (custom[idOrSlug]) {
      delete custom[idOrSlug];
      localStorage.setItem(CUSTOM_BLOGS_KEY, JSON.stringify(custom));
    }
  },

  // Custom / Edited Blogs Persistence
  getCustomBlogs(): Record<string, BlogPost> {
    if (typeof window === 'undefined') return {};
    try {
      const data = localStorage.getItem(CUSTOM_BLOGS_KEY);
      return data ? JSON.parse(data) : {};
    } catch {
      return {};
    }
  },
  saveBackupOnly(blog: BlogPost): void {
    if (typeof window === 'undefined' || !blog) return;
    const stamped = { ...blog, updatedAt: blog.updatedAt || new Date().toISOString() };
    try {
      if (stamped.id) localStorage.setItem(`tmu_backup_${stamped.id}`, JSON.stringify(stamped));
      if (stamped.slug) localStorage.setItem(`tmu_backup_${stamped.slug}`, JSON.stringify(stamped));
      localStorage.setItem('tmu_last_saved_article', JSON.stringify(stamped));
    } catch {}
  },
  removeCustomBlog(idOrSlug: string): void {
    if (typeof window === 'undefined' || !idOrSlug) return;
    try {
      const custom = this.getCustomBlogs();
      let changed = false;
      for (const k in custom) {
        const b = custom[k];
        if (k === idOrSlug || b?.id === idOrSlug || b?.slug === idOrSlug) {
          delete custom[k];
          changed = true;
        }
      }
      if (changed) {
        localStorage.setItem(CUSTOM_BLOGS_KEY, JSON.stringify(custom));
      }
    } catch {}
  },
  saveBlog(blog: BlogPost): void {
    if (typeof window === 'undefined') return;
    const custom = this.getCustomBlogs();
    const key = blog.id || blog.slug;
    // CRITICAL: Never replace existing content with empty/whitespace content
    if (custom[key] && custom[key].content && (!blog.content || !blog.content.trim())) {
      blog = { ...blog, content: custom[key].content };
    }
    const stamped = { ...blog, updatedAt: blog.updatedAt || new Date().toISOString() };
    custom[key] = stamped;
    try {
      localStorage.setItem(CUSTOM_BLOGS_KEY, JSON.stringify(custom));
    } catch {}

    // Safeguard backup: persist immutable emergency backups by ID, slug, and last-saved
    this.saveBackupOnly(stamped);

    // Ensure it is removed from deleted list if re-saved
    const deleted = this.getDeletedBlogIds();
    const filtered = deleted.filter((d) => d !== blog.id && d !== blog.slug);
    localStorage.setItem(DELETED_BLOGS_KEY, JSON.stringify(filtered));
  },
  getCustomBlog(idOrSlug: string): BlogPost | undefined {
    if (typeof window === 'undefined' || !idOrSlug) return undefined;
    const custom = this.getCustomBlogs();
    if (custom[idOrSlug]) return custom[idOrSlug];
    const match = Object.values(custom).find((b) => b.id === idOrSlug || b.slug === idOrSlug);
    if (match) return match;

    // Check emergency backup
    try {
      const raw = localStorage.getItem(`tmu_backup_${idOrSlug}`);
      if (raw) return JSON.parse(raw);
    } catch {}

    return undefined;
  },

  // Merged Blogs for Editorial Views
  getMergedBlogs(initialBlogs: BlogPost[] = []): BlogPost[] {
    if (typeof window === 'undefined') return initialBlogs;

    // One-time cleanup: remove invalid/ghost items, but PRESERVE any item that has valid content
    try {
      const customMap = this.getCustomBlogs();
      const initialMap = new Map(initialBlogs.map((b) => [b.id, b]));
      let changed = false;
      for (const k in customMap) {
        const blog = customMap[k];
        if (
          !blog ||
          !blog.id ||
          String(blog.id).startsWith('__') ||
          String(blog.id).startsWith('subscriber#') ||
          String(blog.id).startsWith('comment#') ||
          (blog.title || '').trim().toLowerCase() === 'untitled article' ||
          (blog.title || '').trim().toLowerCase() === 'untitled post' ||
          (!blog.title && !blog.content && !blog.slug)
        ) {
          delete customMap[k];
          changed = true;
          continue;
        }

        // Only prune from customMap if initialBlogs has this blog AND the server blog already contains full content
        const serverMatch = initialMap.get(blog.id) || initialBlogs.find((b) => b.slug === blog.slug);
        if (serverMatch && serverMatch.content && serverMatch.content.trim()) {
          delete customMap[k];
          changed = true;
        }
      }
      if (changed) {
        localStorage.setItem(CUSTOM_BLOGS_KEY, JSON.stringify(customMap));
      }
    } catch {}

    const customMap = this.getCustomBlogs();
    const deletedIds = this.getDeletedBlogIds();

    // When initialBlogs is provided from the server/DynamoDB, server data is authoritative,
    // but if server blog has stripped content (''), merge content from local storage backup!
    if (initialBlogs && initialBlogs.length > 0) {
      const initialKeys = new Set(initialBlogs.map((b) => b.id));
      const initialSlugs = new Set(initialBlogs.map((b) => b.slug));

      // Append any newly created blogs in offline/local storage that don't exist on server yet
      const offlineOnly: BlogPost[] = [];
      Object.values(customMap).forEach((customBlog) => {
        if (
          customBlog &&
          customBlog.id &&
          !initialKeys.has(customBlog.id) &&
          !initialSlugs.has(customBlog.slug) &&
          !deletedIds.includes(customBlog.id) &&
          !deletedIds.includes(customBlog.slug)
        ) {
          offlineOnly.push(customBlog);
        }
      });

      // Filter out deleted blogs and merge local content if server blog was stripped
      const filtered = initialBlogs
        .filter((b) => !deletedIds.includes(b.id) && !deletedIds.includes(b.slug))
        .map((b) => {
          if (!b.content || !b.content.trim()) {
            const localCustom = customMap[b.id] || customMap[b.slug] || Object.values(customMap).find((c) => c.id === b.id || c.slug === b.slug);
            if (localCustom && localCustom.content && localCustom.content.trim()) {
              return { ...b, content: localCustom.content };
            }
          }
          return b;
        });

      return [...offlineOnly, ...filtered];
    }

    // Fallback when initialBlogs is empty
    return Object.values(customMap).filter(
      (b) => b && b.id && !deletedIds.includes(b.id) && !deletedIds.includes(b.slug)
    );
  },

  // Export current publication state as JSON
  exportBlogsJson(blogs: BlogPost[]): void {
    if (typeof window === 'undefined') return;
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(blogs, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', 'blogs.json');
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  },

  // Reset local browser overrides to live server state (preserves deleted blog IDs!)
  resetToLiveServer(): void {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(CUSTOM_BLOGS_KEY);
  },

  // Reset all likes and views in local storage
  clearAllStats(): void {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(LIKES_KEY);
    const custom = this.getCustomBlogs();
    for (const k in custom) {
      if (custom[k]) {
        custom[k].views = 0;
        custom[k].likes = 0;
      }
    }
    localStorage.setItem(CUSTOM_BLOGS_KEY, JSON.stringify(custom));
  },

  // DynamoDB Direct Credentials (for seamless sync even before server redeploy)
  getDynamoCreds(): { tableName: string; region: string; accessKeyId: string; secretAccessKey: string } | null {
    if (typeof window === 'undefined') return null;
    try {
      const data = localStorage.getItem('tmu_dynamo_creds');
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  },
  setDynamoCreds(creds: { tableName: string; region: string; accessKeyId: string; secretAccessKey: string }): void {
    if (typeof window === 'undefined') return;
    localStorage.setItem('tmu_dynamo_creds', JSON.stringify(creds));
  },

  // Cached Hero Post to prevent flash on page refresh
  getCachedHeroPost(): BlogPost | null {
    if (typeof window === 'undefined') return null;
    try {
      const data = localStorage.getItem('tmu_cached_hero_post');
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  },
  setCachedHeroPost(post: BlogPost): void {
    if (typeof window === 'undefined' || !post) return;
    try {
      localStorage.setItem('tmu_cached_hero_post', JSON.stringify(post));
    } catch {}
  },
  clearCachedHeroPost(): void {
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem('tmu_cached_hero_post');
    } catch {}
  },
};
