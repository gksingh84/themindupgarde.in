import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  ScanCommand,
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
  BatchWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { BlogPost, Subscriber, Comment, DailyAnalyticsRecord, EmailCampaign } from '@/types/blog';
import { getCategoryFallbackImage } from '@/lib/image-utils';
import { scaleCountMapToTotal } from '@/lib/analytics-utils';
import fs from 'fs';
import path from 'path';
import os from 'os';

const DYNAMO_CONFIG_FILE = path.join(os.tmpdir(), 'tmu_dynamo_config.json');

const BLOG_LIST_CACHE_TTL_MS = 120_000; // 2 minutes
const SINGLE_BLOG_CACHE_TTL_MS = 60_000; // 1 minute
const LIST_CACHE_TTL_MS = 60_000; // 1 minute
const DELETED_IDS_CACHE_TTL_MS = 300_000; // 5 minutes

interface TmuDynamoCacheStore {
  allBlogs: { data: BlogPost[]; expiresAt: number } | null;
  allBlogsInFlight: Promise<BlogPost[] | null> | null;
  slugToId: Map<string, string>;
  singleBlog: Map<string, { data: BlogPost; expiresAt: number }>;
  singleBlogInFlight: Map<string, Promise<BlogPost | null>>;
  deletedIds: { data: string[]; expiresAt: number } | null;
  subscribers: { data: Subscriber[]; expiresAt: number } | null;
  subscribersInFlight: Promise<Subscriber[] | null> | null;
  comments: { data: Comment[]; expiresAt: number } | null;
  commentsInFlight: Promise<Comment[] | null> | null;
  analyticsDays: { data: DailyAnalyticsRecord[]; expiresAt: number } | null;
  analyticsDaysInFlight: Promise<DailyAnalyticsRecord[] | null> | null;
  campaigns: { data: EmailCampaign[]; expiresAt: number } | null;
  campaignsInFlight: Promise<EmailCampaign[] | null> | null;
  hasPurgedSampleSubscribers: boolean;
}

function getDynamoCache(): TmuDynamoCacheStore {
  const g = globalThis as typeof globalThis & { __tmuDynamoCache?: TmuDynamoCacheStore };
  if (!g.__tmuDynamoCache) {
    g.__tmuDynamoCache = {
      allBlogs: null,
      allBlogsInFlight: null,
      slugToId: new Map(),
      singleBlog: new Map(),
      singleBlogInFlight: new Map(),
      deletedIds: null,
      subscribers: null,
      subscribersInFlight: null,
      comments: null,
      commentsInFlight: null,
      analyticsDays: null,
      analyticsDaysInFlight: null,
      campaigns: null,
      campaignsInFlight: null,
      hasPurgedSampleSubscribers: false,
    };
  }
  return g.__tmuDynamoCache;
}

export function invalidateDynamoBlogCaches(idOrSlug?: string) {
  const cache = getDynamoCache();
  cache.allBlogs = null;
  cache.allBlogsInFlight = null;
  if (idOrSlug) {
    const key = idOrSlug.toLowerCase().trim();
    cache.singleBlog.delete(key);
    cache.singleBlog.delete(idOrSlug);
    const mappedId = cache.slugToId.get(key);
    if (mappedId) {
      cache.singleBlog.delete(mappedId);
      cache.singleBlog.delete(mappedId.toLowerCase());
    }
  } else {
    cache.singleBlog.clear();
  }
}

export function invalidateDynamoAnalyticsCache() {
  const cache = getDynamoCache();
  cache.analyticsDays = null;
  cache.analyticsDaysInFlight = null;
}

// Helper to check multiple environment variable aliases (Amplify blocks variables starting with "AWS_")
function getEnvValue(keys: string[], fallback = ''): string {
  for (const k of keys) {
    const val = process.env[k];
    if (val && typeof val === 'string' && val.trim() !== '') {
      return val.trim();
    }
  }
  return fallback;
}

let runtimeConfig: {
  tableName?: string;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
} | null = null;

function loadDiskConfig() {
  if (runtimeConfig?.accessKeyId && runtimeConfig?.secretAccessKey) return;
  try {
    if (fs.existsSync(DYNAMO_CONFIG_FILE)) {
      const raw = fs.readFileSync(DYNAMO_CONFIG_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.accessKeyId) {
        runtimeConfig = { ...(runtimeConfig || {}), ...parsed };
      }
    }
  } catch {}

  // Parse .env.production or .env files directly if present
  try {
    const envPaths = [
      path.join(process.cwd(), '.env.production'),
      path.join(process.cwd(), '.env'),
      path.join(process.cwd(), '.env.local'),
    ];
    for (const p of envPaths) {
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, 'utf-8');
        const lines = raw.split('\n');
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const idx = trimmed.indexOf('=');
          if (idx > -1) {
            const k = trimmed.slice(0, idx).trim();
            const v = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
            if (!process.env[k] && v) {
              process.env[k] = v;
            }
          }
        }
      }
    }
  } catch {}
}

export function setDynamoRuntimeConfig(config: {
  tableName?: string;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}) {
  const prev = runtimeConfig;
  const next = { ...(runtimeConfig || {}), ...config };
  const changed =
    prev?.tableName !== next.tableName ||
    prev?.region !== next.region ||
    prev?.accessKeyId !== next.accessKeyId ||
    prev?.secretAccessKey !== next.secretAccessKey;
  runtimeConfig = next;
  if (changed) {
    docClientInstance = null; // Re-create client only when credentials actually change
    const g = globalThis as typeof globalThis & { __tmuDynamoCache?: TmuDynamoCacheStore };
    delete g.__tmuDynamoCache;
    try {
      fs.writeFileSync(DYNAMO_CONFIG_FILE, JSON.stringify(runtimeConfig), 'utf-8');
    } catch {}
  }
}

export function applyDynamoCredsHeader(headerValue?: string | null) {
  if (!headerValue) return;
  try {
    let raw = headerValue;
    if (typeof raw === 'string' && (raw.startsWith('%') || raw.includes('%22') || raw.includes('%7B'))) {
      try {
        raw = decodeURIComponent(raw);
      } catch {}
    }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (parsed && (parsed.accessKeyId || parsed.secretAccessKey)) {
      setDynamoRuntimeConfig(parsed);
    }
  } catch {}
}

export function getDynamoTableName(): string {
  loadDiskConfig();
  if (runtimeConfig?.tableName) return runtimeConfig.tableName;
  return getEnvValue(
    ['DYNAMODB_TABLE_NAME', 'TMU_DYNAMODB_TABLE_NAME', 'DYNAMO_TABLE_NAME'],
    'tmu_blogs'
  );
}

export function getDynamoRegion(): string {
  loadDiskConfig();
  if (runtimeConfig?.region) return runtimeConfig.region;
  return getEnvValue(
    [
      'APP_AWS_REGION',
      'MY_AWS_REGION',
      'DYNAMO_REGION',
      'AWS_REGION',
      'AWS_DEFAULT_REGION',
    ],
    'ap-south-1'
  );
}

export function getDynamoAccessKeyId(): string {
  loadDiskConfig();
  if (runtimeConfig?.accessKeyId) return runtimeConfig.accessKeyId;
  return getEnvValue([
    'APP_AWS_ACCESS_KEY_ID',
    'DYNAMODB_ACCESS_KEY_ID',
    'DYNAMO_ACCESS_KEY_ID',
    'TMU_AWS_ACCESS_KEY_ID',
    'TMU_DYNAMO_ACCESS_KEY_ID',
    'MY_AWS_ACCESS_KEY_ID',
    'AWS_ACCESS_KEY_ID',
  ]);
}

export function getDynamoSecretAccessKey(): string {
  loadDiskConfig();
  if (runtimeConfig?.secretAccessKey) return runtimeConfig.secretAccessKey;
  return getEnvValue([
    'APP_AWS_SECRET_ACCESS_KEY',
    'DYNAMODB_SECRET_ACCESS_KEY',
    'DYNAMO_SECRET_ACCESS_KEY',
    'TMU_AWS_SECRET_ACCESS_KEY',
    'TMU_DYNAMO_SECRET_ACCESS_KEY',
    'MY_AWS_SECRET_ACCESS_KEY',
    'AWS_SECRET_ACCESS_KEY',
  ]);
}

let docClientInstance: DynamoDBDocumentClient | null = null;

export function isDynamoDBConfigured(): boolean {
  loadDiskConfig();
  const hasTable = Boolean(getDynamoTableName());
  const hasExplicitCreds = Boolean(
    getDynamoAccessKeyId() && getDynamoSecretAccessKey()
  );

  return hasTable && hasExplicitCreds;
}

export function getDynamoDBClient(): DynamoDBDocumentClient {
  if (docClientInstance) return docClientInstance;

  const clientConfig: any = {
    region: getDynamoRegion(),
  };

  const accessKeyId = getDynamoAccessKeyId();
  const secretAccessKey = getDynamoSecretAccessKey();

  if (accessKeyId && secretAccessKey) {
    clientConfig.credentials = {
      accessKeyId,
      secretAccessKey,
    };
  }

  const rawClient = new DynamoDBClient(clientConfig);
  docClientInstance = DynamoDBDocumentClient.from(rawClient, {
    marshallOptions: {
      removeUndefinedValues: true,
      convertEmptyValues: true,
    },
    unmarshallOptions: {
      wrapNumbers: false,
    },
  });

  return docClientInstance;
}

/**
 * Helper to determine if an item is a valid blog article and not a system record, subscriber, comment, or ghost item.
 */
export function isBlogItem(b: any): boolean {
  if (!b || !b.id) return false;
  const idStr = String(b.id);
  // System items, subscribers, comments, analytics, campaigns, settings, logs, markers
  if (
    idStr.startsWith('__') ||
    idStr.startsWith('subscriber#') ||
    idStr.startsWith('comment#') ||
    idStr.startsWith('analytics#') ||
    idStr.startsWith('campaign#') ||
    idStr.startsWith('setting#')
  ) {
    return false;
  }
  const typeStr = String(b.type || '').toLowerCase();
  if (
    [
      'subscriber',
      'comment',
      'analytics_day',
      'email_campaign',
      'admin_auth',
      'notification_settings',
      'notification_logs',
      'stats_reset_marker',
      'deleted_blogs_marker',
    ].includes(typeStr)
  ) {
    return false;
  }
  // Must have a real title or slug or content.
  // A ghost item with no content and no slug, or with default "Untitled Article", is not a blog.
  const title = String(b.title || '').trim();
  const slug = String(b.slug || '').trim();
  const content = String(b.content || '').trim();
  if (!content && !slug && (!title || title.toLowerCase() === 'untitled article' || title.toLowerCase() === 'untitled post')) {
    return false;
  }
  return true;
}

/**
 * Fetch all blogs from AWS DynamoDB (returns null on connection error so caller falls back gracefully).
 */
export async function getAllBlogsFromDynamoDB(options?: { bypassCache?: boolean }): Promise<BlogPost[] | null> {
  if (!isDynamoDBConfigured()) return null;

  const cache = getDynamoCache();
  const now = Date.now();
  if (!options?.bypassCache && cache.allBlogs && cache.allBlogs.expiresAt > now) {
    return cache.allBlogs.data;
  }

  if (!options?.bypassCache && cache.allBlogsInFlight) {
    return cache.allBlogsInFlight;
  }

  const runScan = async (): Promise<BlogPost[] | null> => {
    try {
      const client = getDynamoDBClient();
      const allItems: any[] = [];
      let lastEvaluatedKey: Record<string, any> | undefined = undefined;

      do {
        const command: ScanCommand = new ScanCommand({
          TableName: getDynamoTableName(),
          ExclusiveStartKey: lastEvaluatedKey,
        });
        const response = await client.send(command);

        if (response.Items) {
          allItems.push(...response.Items);
        }
        lastEvaluatedKey = response.LastEvaluatedKey;
      } while (lastEvaluatedKey);

      // Auto-purge any corrupted ghost records from DynamoDB (e.g. empty drafts without content/slug/title)
      for (const item of allItems) {
        if (item && item.id) {
          const idStr = String(item.id);
          const typeStr = String(item.type || '').toLowerCase();
          const title = String(item.title || '').trim().toLowerCase();
          const content = String(item.content || '').trim();
          const slug = String(item.slug || '').trim();
          const email = String(item.email || '').trim();

          if (
            !idStr.startsWith('__') &&
            !idStr.startsWith('subscriber#') &&
            !idStr.startsWith('comment#') &&
            !idStr.startsWith('analytics#') &&
            !idStr.startsWith('campaign#') &&
            !idStr.startsWith('setting#') &&
            !['subscriber', 'comment', 'analytics_day', 'email_campaign', 'admin_auth', 'notification_settings', 'notification_logs', 'stats_reset_marker', 'deleted_blogs_marker'].includes(typeStr) &&
            !email &&
            !content &&
            !slug &&
            (!title || title === 'untitled article' || title === 'untitled post')
          ) {
            try {
              client.send(new DeleteCommand({ TableName: getDynamoTableName(), Key: { id: item.id } })).catch(() => {});
            } catch {}
          }
        }
      }

      const deletedIds = await getDeletedBlogIdsFromDynamoDB();
      const deletedSet = new Set(deletedIds.map((d) => String(d).toLowerCase()));

      const result = (allItems as BlogPost[])
        .filter((b) => isBlogItem(b))
        .filter(
          (b) =>
            !deletedSet.has(String(b.id).toLowerCase()) &&
            !deletedSet.has(String(b.slug || '').toLowerCase())
        )
        .map((b) => {
          const excerpt =
            b.excerpt ||
            b.subtitle ||
            (b.content ? b.content.replace(/<[^>]*>/g, '').trim().slice(0, 180) + '...' : '');

          let coverImage = b.coverImage;
          if (coverImage && coverImage.startsWith('data:image')) {
            coverImage = `/api/blogs/${encodeURIComponent(b.id)}/cover`;
          } else if (!coverImage) {
            coverImage = getCategoryFallbackImage(b.category);
          }

          if (b.slug && b.id) {
            cache.slugToId.set(String(b.slug).toLowerCase().trim(), String(b.id));
          }

          return {
            ...b,
            content: b.content || '',
            excerpt,
            coverImage,
            title: b.title || 'Untitled Article',
            slug: b.slug || `post-${b.id}`,
            category: b.category || 'General',
            subcategory: b.subcategory || '',
            tags: Array.isArray(b.tags) ? b.tags : [],
            author: b.author && typeof b.author === 'object' ? {
              name: b.author.name || 'Gaurav Kumar Singh',
              avatar: b.author.avatar || '',
              role: b.author.role || 'Editor'
            } : {
              name: 'Gaurav Kumar Singh',
              avatar: '',
              role: 'Editor'
            },
            views: typeof b.views === 'number' ? b.views : 0,
            likes: typeof b.likes === 'number' ? b.likes : 0,
            status: b.status || 'published',
          };
        });

      cache.allBlogs = { data: result, expiresAt: Date.now() + BLOG_LIST_CACHE_TTL_MS };
      return result;
    } catch (error) {
      console.warn('DynamoDB Scan Notice (will use local fallback):', error);
      return null;
    } finally {
      cache.allBlogsInFlight = null;
    }
  };

  const promise = runScan();
  if (!options?.bypassCache) {
    cache.allBlogsInFlight = promise;
  }
  return promise;
}

/**
 * Fetch a single blog by ID or Slug from AWS DynamoDB.
 */
export async function getBlogByIdOrSlugFromDynamoDB(
  idOrSlug: string,
  options?: { bypassCache?: boolean }
): Promise<BlogPost | null> {
  if (!isDynamoDBConfigured() || !idOrSlug) return null;

  const cache = getDynamoCache();
  const normalizedKey = String(idOrSlug).toLowerCase().trim();
  const now = Date.now();

  if (!options?.bypassCache) {
    const cached = cache.singleBlog.get(normalizedKey) || cache.singleBlog.get(idOrSlug);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
    const existingInFlight = cache.singleBlogInFlight.get(normalizedKey);
    if (existingInFlight) {
      return existingInFlight;
    }
  }

  const cacheResult = (item: BlogPost) => {
    const expiresAt = Date.now() + SINGLE_BLOG_CACHE_TTL_MS;
    if (item.id) {
      cache.singleBlog.set(String(item.id), { data: item, expiresAt });
      cache.singleBlog.set(String(item.id).toLowerCase(), { data: item, expiresAt });
    }
    if (item.slug) {
      const slugKey = String(item.slug).toLowerCase().trim();
      cache.singleBlog.set(slugKey, { data: item, expiresAt });
      if (item.id) cache.slugToId.set(slugKey, String(item.id));
    }
    cache.singleBlog.set(normalizedKey, { data: item, expiresAt });
  };

  const fetchOne = async (): Promise<BlogPost | null> => {
    try {
      const client = getDynamoDBClient();

      // 1. Check cached slug -> id mapping so slug lookups use O(1) GetItem instead of full-table Scan
      const mappedId = cache.slugToId.get(normalizedKey);
      const primaryLookupKey = mappedId || idOrSlug;

      const getCommand = new GetCommand({
        TableName: getDynamoTableName(),
        Key: { id: primaryLookupKey },
      });
      const getRes = await client.send(getCommand);
      if (getRes.Item && isBlogItem(getRes.Item)) {
        const blog = getRes.Item as BlogPost;
        cacheResult(blog);
        return blog;
      }

      // 2. Warm the list cache once (populates slugToId for all articles) and use GetItem by resolved ID
      if (!mappedId) {
        const all = await getAllBlogsFromDynamoDB();
        const foundMeta = all?.find(
          (b) =>
            String(b.id).toLowerCase() === normalizedKey ||
            String(b.slug || '').toLowerCase().trim() === normalizedKey
        );
        if (foundMeta && foundMeta.id) {
          cache.slugToId.set(normalizedKey, String(foundMeta.id));
          const directRes = await client.send(
            new GetCommand({
              TableName: getDynamoTableName(),
              Key: { id: foundMeta.id },
            })
          );
          if (directRes.Item && isBlogItem(directRes.Item)) {
            const blog = directRes.Item as BlogPost;
            cacheResult(blog);
            return blog;
          }
        }
      }

      // 3. Final fallback scan only if still unresolved (e.g., alias or uncached newly created slug)
      let lastEvaluatedKey: Record<string, any> | undefined = undefined;
      do {
        const scanCommand: ScanCommand = new ScanCommand({
          TableName: getDynamoTableName(),
          FilterExpression: 'slug = :s OR id = :s',
          ExpressionAttributeValues: {
            ':s': idOrSlug,
          },
          ExclusiveStartKey: lastEvaluatedKey,
        });
        const scanRes = await client.send(scanCommand);
        if (scanRes.Items && scanRes.Items.length > 0) {
          const match = scanRes.Items.find(isBlogItem);
          if (match) {
            const blog = match as BlogPost;
            cacheResult(blog);
            return blog;
          }
        }
        lastEvaluatedKey = scanRes.LastEvaluatedKey;
      } while (lastEvaluatedKey);

      return null;
    } catch (error) {
      console.error(`DynamoDB Get Error for ${idOrSlug}:`, error);
      return null;
    } finally {
      cache.singleBlogInFlight.delete(normalizedKey);
    }
  };

  const promise = fetchOne();
  if (!options?.bypassCache) {
    cache.singleBlogInFlight.set(normalizedKey, promise);
  }
  return promise;
}

/**
 * Put or update a blog post in AWS DynamoDB.
 */
export async function saveBlogToDynamoDB(blog: BlogPost): Promise<boolean> {
  if (!isDynamoDBConfigured() || !blog || !blog.id) return false;

  try {
    let coverImage = blog.coverImage;
    let existingCache: BlogPost | null | undefined = undefined;
    const loadExistingOnce = async () => {
      if (existingCache === undefined) {
        existingCache =
          (await getBlogByIdOrSlugFromDynamoDB(blog.id)) ||
          (blog.slug ? await getBlogByIdOrSlugFromDynamoDB(blog.slug) : null);
      }
      return existingCache;
    };

    // Guard: Never overwrite a stored base64 or valid image with the /cover route proxy URL
    if (coverImage && coverImage.startsWith('/api/blogs/') && coverImage.endsWith('/cover')) {
      const existing = await loadExistingOnce();
      if (existing && existing.coverImage && !existing.coverImage.startsWith('/api/blogs/')) {
        coverImage = existing.coverImage;
      } else {
        // Fallback to local catalog or category default if no valid image stored yet
        try {
          const localPath = path.join(process.cwd(), 'src', 'data', 'blogs.json');
          if (fs.existsSync(localPath)) {
            const list = JSON.parse(fs.readFileSync(localPath, 'utf-8'));
            const match = list.find((item: any) => item.id === blog.id || (item.slug && item.slug === blog.slug));
            if (match && match.coverImage && !match.coverImage.startsWith('/api/blogs/')) {
              coverImage = match.coverImage;
            }
          }
        } catch {}
        if (!coverImage || (coverImage.startsWith('/api/blogs/') && coverImage.endsWith('/cover'))) {
          coverImage = getCategoryFallbackImage(blog.category);
        }
      }
    }

    const client = getDynamoDBClient();

    // Guard: Never wipe out existing content if incoming blog has empty content
    let finalContent = blog.content;
    if (!finalContent || !finalContent.trim()) {
      const existing = await loadExistingOnce();
      if (existing && existing.content && existing.content.trim()) {
        finalContent = existing.content;
      } else {
        try {
          const localPath = path.join(process.cwd(), 'src', 'data', 'blogs.json');
          if (fs.existsSync(localPath)) {
            const list = JSON.parse(fs.readFileSync(localPath, 'utf-8'));
            const match = list.find((item: any) => item.id === blog.id || (item.slug && item.slug === blog.slug));
            if (match && match.content && match.content.trim()) {
              finalContent = match.content;
            }
          }
        } catch {}
      }
    }

    const command = new PutCommand({
      TableName: getDynamoTableName(),
      Item: {
        ...blog,
        content: finalContent || '',
        coverImage: coverImage || getCategoryFallbackImage(blog.category),
        type: 'blog',
        updatedAt: new Date().toISOString(),
      },
    });
    await client.send(command);
    invalidateDynamoBlogCaches(blog.id);
    if (blog.slug) invalidateDynamoBlogCaches(blog.slug);
    return true;
  } catch (error) {
    console.error(`DynamoDB Put Error for ${blog.id}:`, error);
    return false;
  }
}

const DELETED_BLOGS_MARKER_ID = '__tmu_deleted_blogs';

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

/**
 * Fetch list of permanently deleted blog IDs and slugs from DynamoDB.
 */
export async function getDeletedBlogIdsFromDynamoDB(): Promise<string[]> {
  const defaults = [...PERMANENT_DELETED_BLOG_IDS];
  if (!isDynamoDBConfigured()) return defaults;

  const cache = getDynamoCache();
  const now = Date.now();
  if (cache.deletedIds && cache.deletedIds.expiresAt > now) {
    return cache.deletedIds.data;
  }

  try {
    const client = getDynamoDBClient();
    const command = new GetCommand({
      TableName: getDynamoTableName(),
      Key: { id: DELETED_BLOGS_MARKER_ID },
    });
    const res = await client.send(command);
    if (res.Item && Array.isArray(res.Item.deletedIds)) {
      const merged = Array.from(new Set([...defaults, ...res.Item.deletedIds.map(String)]));
      cache.deletedIds = { data: merged, expiresAt: now + DELETED_IDS_CACHE_TTL_MS };
      return merged;
    }
  } catch (error) {
    console.warn('DynamoDB getDeletedBlogIds notice:', error);
  }
  cache.deletedIds = { data: defaults, expiresAt: now + DELETED_IDS_CACHE_TTL_MS };
  return defaults;
}

/**
 * Permanently mark a blog ID or slug as deleted in DynamoDB so it is never re-seeded or resurrected.
 */
export async function recordDeletedBlogInDynamoDB(idOrSlug: string): Promise<boolean> {
  if (!isDynamoDBConfigured() || !idOrSlug) return false;
  try {
    const client = getDynamoDBClient();
    const existing = await getDeletedBlogIdsFromDynamoDB();
    const cleanId = String(idOrSlug).trim();
    if (!existing.includes(cleanId)) {
      existing.push(cleanId);
    }
    await client.send(
      new PutCommand({
        TableName: getDynamoTableName(),
        Item: {
          id: DELETED_BLOGS_MARKER_ID,
          type: 'deleted_blogs_marker',
          deletedIds: existing,
          updatedAt: new Date().toISOString(),
        },
      })
    );
    getDynamoCache().deletedIds = {
      data: existing,
      expiresAt: Date.now() + DELETED_IDS_CACHE_TTL_MS,
    };
    return true;
  } catch (error) {
    console.warn(`DynamoDB recordDeletedBlogInDynamoDB warning for ${idOrSlug}:`, error);
    return false;
  }
}

/**
 * Delete a blog post by ID from AWS DynamoDB and permanently record it as deleted.
 */
export async function deleteBlogFromDynamoDB(id: string): Promise<boolean> {
  if (!isDynamoDBConfigured() || !id) return false;

  try {
    const client = getDynamoDBClient();
    const command = new DeleteCommand({
      TableName: getDynamoTableName(),
      Key: { id },
    });
    await client.send(command);
    // Permanently record in the deleted marker so this blog is never re-seeded or resurrected
    await recordDeletedBlogInDynamoDB(id);
    invalidateDynamoBlogCaches(id);
    return true;
  } catch (error) {
    console.error(`DynamoDB Delete Error for ${id}:`, error);
    return false;
  }
}

/**
 * Ensure only one blog is featured in AWS DynamoDB: unfeatures all other blogs except the specified ID.
 */
export async function unfeatureOtherBlogsInDynamoDB(exceptId: string): Promise<number> {
  if (!isDynamoDBConfigured()) return 0;
  try {
    const client = getDynamoDBClient();
    const tableName = getDynamoTableName();
    const allBlogs = await getAllBlogsFromDynamoDB({ bypassCache: true });
    if (!allBlogs || allBlogs.length === 0) return 0;

    let unfeaturedCount = 0;
    for (const b of allBlogs) {
      if (b.id !== exceptId && b.featured) {
        try {
          await client.send(
            new UpdateCommand({
              TableName: tableName,
              Key: { id: b.id },
              UpdateExpression: 'SET featured = :f, updatedAt = :now',
              ExpressionAttributeValues: {
                ':f': false,
                ':now': new Date().toISOString(),
              },
            })
          );
          unfeaturedCount++;
        } catch (err) {
          console.warn(`Failed to unfeature blog ${b.id} in DynamoDB:`, err);
        }
      }
    }
    if (unfeaturedCount > 0) invalidateDynamoBlogCaches();
    return unfeaturedCount;
  } catch (err) {
    console.warn('Error in unfeatureOtherBlogsInDynamoDB:', err);
    return 0;
  }
}

/**
 * Put each blog individually into AWS DynamoDB with detailed error diagnostics.
 */
export async function saveBlogsToDynamoDBDetailed(
  blogs: BlogPost[],
  overrideConfig?: {
    tableName?: string;
    region?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
  }
): Promise<{ success: boolean; error?: string; savedCount?: number }> {
  if (overrideConfig?.accessKeyId && overrideConfig?.secretAccessKey) {
    setDynamoRuntimeConfig(overrideConfig);
  }
  if (!isDynamoDBConfigured()) {
    return {
      success: false,
      error: 'DynamoDB environment variables not detected (missing APP_AWS_ACCESS_KEY_ID or APP_AWS_SECRET_ACCESS_KEY).',
    };
  }
  if (!blogs || blogs.length === 0) {
    return { success: false, error: 'No articles provided to save.' };
  }

  try {
    const client = getDynamoDBClient();
    const tableName = getDynamoTableName();

    let savedCount = 0;
    for (const blog of blogs) {
      if (!blog || !blog.id) continue;

      // CRITICAL GUARD: Never wipe out existing content if incoming blog has empty/whitespace content
      let finalContent = blog.content;
      if (!finalContent || !finalContent.trim()) {
        const existing = await getBlogByIdOrSlugFromDynamoDB(blog.id);
        if (existing && existing.content && existing.content.trim()) {
          finalContent = existing.content;
        } else {
          try {
            const localPath = path.join(process.cwd(), 'src', 'data', 'blogs.json');
            if (fs.existsSync(localPath)) {
              const list = JSON.parse(fs.readFileSync(localPath, 'utf-8'));
              const match = list.find((item: any) => item.id === blog.id || (item.slug && item.slug === blog.slug));
              if (match && match.content && match.content.trim()) {
                finalContent = match.content;
              }
            }
          } catch {}
        }
      }

      // CRITICAL GUARD: Never wipe out existing cover image with self-referencing proxy or fallback
      let coverImage = blog.coverImage;
      if (!coverImage || (coverImage.startsWith('/api/blogs/') && coverImage.endsWith('/cover'))) {
        const existing = await getBlogByIdOrSlugFromDynamoDB(blog.id);
        if (existing && existing.coverImage && !existing.coverImage.startsWith('/api/blogs/')) {
          coverImage = existing.coverImage;
        }
      }

      const cleanItem: any = {
        ...blog,
        id: String(blog.id),
        content: finalContent || '',
        coverImage: coverImage || getCategoryFallbackImage(blog.category),
        type: 'blog',
        slug: String(blog.slug || `post-${blog.id}`),
        updatedAt: new Date().toISOString(),
      };

      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: cleanItem,
        })
      );
      savedCount++;
    }

    invalidateDynamoBlogCaches();
    return { success: true, savedCount };
  } catch (error: any) {
    console.error('DynamoDB Detailed Put Error:', error);
    const errorMsg = error?.message || error?.name || String(error);
    return {
      success: false,
      error: errorMsg,
    };
  }
}

/**
 * Save multiple blogs to AWS DynamoDB.
 */
export async function saveBlogsBatchToDynamoDB(blogs: BlogPost[]): Promise<boolean> {
  const result = await saveBlogsToDynamoDBDetailed(blogs);
  return result.success;
}

/**
 * If the DynamoDB table is empty, seed it with the initial blogs.
 */
export async function seedDynamoDBIfEmpty(seedBlogs: BlogPost[]): Promise<boolean> {
  if (!isDynamoDBConfigured() || !seedBlogs || seedBlogs.length === 0) return false;

  try {
    const existing = await getAllBlogsFromDynamoDB();
    if (existing !== null && existing.length === 0) {
      console.log(`DynamoDB table ${getDynamoTableName()} is empty. Seeding ${seedBlogs.length} initial blogs...`);
      return await saveBlogsBatchToDynamoDB(seedBlogs);
    }
    return Boolean(existing && existing.length > 0);
  } catch (error) {
    console.warn('DynamoDB seed notice:', error);
    return false;
  }
}

/**
 * Atomically increment views for a blog in AWS DynamoDB.
 */
export async function incrementBlogViewsInDynamoDB(id: string): Promise<number | null> {
  if (!isDynamoDBConfigured() || !id) return null;
  try {
    const client = getDynamoDBClient();
    const command = new UpdateCommand({
      TableName: getDynamoTableName(),
      Key: { id },
      UpdateExpression: 'SET #views = if_not_exists(#views, :zero) + :inc, #updatedAt = :now',
      ExpressionAttributeNames: {
        '#views': 'views',
        '#updatedAt': 'updatedAt',
      },
      ExpressionAttributeValues: {
        ':zero': 0,
        ':inc': 1,
        ':now': new Date().toISOString(),
      },
      ReturnValues: 'UPDATED_NEW',
    });
    const res = await client.send(command);
    const views = typeof res.Attributes?.views === 'number' ? res.Attributes.views : null;
    if (views !== null) {
      const cache = getDynamoCache();
      cache.singleBlog.delete(id);
      cache.singleBlog.delete(id.toLowerCase());
      if (cache.allBlogs) {
        const match = cache.allBlogs.data.find((b) => b.id === id);
        if (match) match.views = views;
      }
    }
    return views;
  } catch (error) {
    console.error(`DynamoDB view increment error for ${id}:`, error);
    return null;
  }
}

/**
 * Atomically increment likes for a blog in AWS DynamoDB.
 */
export async function incrementBlogLikesInDynamoDB(id: string): Promise<number | null> {
  if (!isDynamoDBConfigured() || !id) return null;
  try {
    const client = getDynamoDBClient();
    const command = new UpdateCommand({
      TableName: getDynamoTableName(),
      Key: { id },
      UpdateExpression: 'SET #likes = if_not_exists(#likes, :zero) + :inc, #updatedAt = :now',
      ExpressionAttributeNames: {
        '#likes': 'likes',
        '#updatedAt': 'updatedAt',
      },
      ExpressionAttributeValues: {
        ':zero': 0,
        ':inc': 1,
        ':now': new Date().toISOString(),
      },
      ReturnValues: 'UPDATED_NEW',
    });
    const res = await client.send(command);
    const likes = typeof res.Attributes?.likes === 'number' ? res.Attributes.likes : null;
    invalidateDynamoBlogCaches(id);
    return likes;
  } catch (error) {
    console.error(`DynamoDB like increment error for ${id}:`, error);
    return null;
  }
}

/**
 * Atomically decrement likes for a blog in AWS DynamoDB (never below 0).
 */
export async function decrementBlogLikesInDynamoDB(id: string): Promise<number | null> {
  if (!isDynamoDBConfigured() || !id) return null;
  try {
    const current = await getBlogByIdOrSlugFromDynamoDB(id);
    const newLikes = Math.max(0, (current?.likes || 0) - 1);
    const client = getDynamoDBClient();
    const command = new UpdateCommand({
      TableName: getDynamoTableName(),
      Key: { id },
      UpdateExpression: 'SET #likes = :val, #updatedAt = :now',
      ExpressionAttributeNames: {
        '#likes': 'likes',
        '#updatedAt': 'updatedAt',
      },
      ExpressionAttributeValues: {
        ':val': newLikes,
        ':now': new Date().toISOString(),
      },
      ReturnValues: 'UPDATED_NEW',
    });
    const res = await client.send(command);
    const updated = typeof res.Attributes?.likes === 'number' ? res.Attributes.likes : newLikes;
    invalidateDynamoBlogCaches(id);
    return updated;
  } catch (error) {
    console.error(`DynamoDB like decrement error for ${id}:`, error);
    return null;
  }
}

/**
 * Fetch all actual subscribers from AWS DynamoDB.
 */
export async function getAllSubscribersFromDynamoDB(options?: { bypassCache?: boolean }): Promise<Subscriber[] | null> {
  if (!isDynamoDBConfigured()) return null;
  const cache = getDynamoCache();
  const now = Date.now();
  if (!options?.bypassCache && cache.subscribers && cache.subscribers.expiresAt > now) {
    return cache.subscribers.data;
  }
  if (!options?.bypassCache && cache.subscribersInFlight) {
    return cache.subscribersInFlight;
  }

  const runScan = async (): Promise<Subscriber[] | null> => {
    try {
      const client = getDynamoDBClient();
      const allItems: any[] = [];
      let lastEvaluatedKey: Record<string, any> | undefined = undefined;

      do {
        const command: ScanCommand = new ScanCommand({
          TableName: getDynamoTableName(),
          FilterExpression: '#type = :sub OR begins_with(#id, :prefix)',
          ExpressionAttributeNames: {
            '#type': 'type',
            '#id': 'id',
          },
          ExpressionAttributeValues: {
            ':sub': 'subscriber',
            ':prefix': 'subscriber#',
          },
          ExclusiveStartKey: lastEvaluatedKey,
        });
        const res = await client.send(command);
        if (res.Items) {
          allItems.push(...res.Items);
        }
        lastEvaluatedKey = res.LastEvaluatedKey;
      } while (lastEvaluatedKey);

      const sampleItems = allItems.filter((item) => item && item.email && item.email.includes('example.com'));
      if (sampleItems.length > 0 && !cache.hasPurgedSampleSubscribers) {
        cache.hasPurgedSampleSubscribers = true;
        for (const item of sampleItems) {
          client.send(new DeleteCommand({ TableName: getDynamoTableName(), Key: { id: item.id } })).catch(() => {});
        }
      } else {
        cache.hasPurgedSampleSubscribers = true;
      }

      const result = (allItems as any[])
        .filter((item) => item && item.email && !item.email.includes('example.com'))
        .map((item) => ({
          id: String(item.id),
          email: String(item.email),
          name: item.name ? String(item.name) : undefined,
          subscribedAt: String(item.subscribedAt || new Date().toISOString()),
          status: (item.status === 'unsubscribed' ? 'unsubscribed' : 'active') as 'active' | 'unsubscribed',
        }));

      cache.subscribers = { data: result, expiresAt: Date.now() + LIST_CACHE_TTL_MS };
      return result;
    } catch (error) {
      console.warn('DynamoDB Subscribers Scan Notice:', error);
      return null;
    } finally {
      cache.subscribersInFlight = null;
    }
  };

  const promise = runScan();
  if (!options?.bypassCache) {
    cache.subscribersInFlight = promise;
  }
  return promise;
}

/**
 * Save an actual subscriber to AWS DynamoDB.
 */
export async function saveSubscriberToDynamoDB(sub: Subscriber): Promise<boolean> {
  if (!isDynamoDBConfigured() || !sub || !sub.email) return false;
  try {
    const client = getDynamoDBClient();
    const cleanEmail = sub.email.toLowerCase().trim();
    const command = new PutCommand({
      TableName: getDynamoTableName(),
      Item: {
        id: `subscriber#${cleanEmail}`,
        type: 'subscriber',
        email: cleanEmail,
        name: sub.name || cleanEmail.split('@')[0],
        subscribedAt: sub.subscribedAt || new Date().toISOString(),
        status: sub.status || 'active',
        updatedAt: new Date().toISOString(),
      },
    });
    await client.send(command);
    getDynamoCache().subscribers = null;
    return true;
  } catch (error) {
    console.error(`DynamoDB saveSubscriber Error for ${sub.email}:`, error);
    return false;
  }
}

/**
 * Delete a subscriber by ID or Email from AWS DynamoDB.
 */
export async function deleteSubscriberFromDynamoDB(idOrEmail: string): Promise<boolean> {
  if (!isDynamoDBConfigured() || !idOrEmail) return false;
  try {
    const client = getDynamoDBClient();
    const targetId = idOrEmail.startsWith('subscriber#')
      ? idOrEmail
      : `subscriber#${idOrEmail.toLowerCase().trim()}`;
    const command = new DeleteCommand({
      TableName: getDynamoTableName(),
      Key: { id: targetId },
    });
    await client.send(command);
    getDynamoCache().subscribers = null;
    return true;
  } catch (error) {
    console.error(`DynamoDB deleteSubscriber Error for ${idOrEmail}:`, error);
    return false;
  }
}

/**
 * Purge any legacy sample subscribers from DynamoDB.
 */
export async function purgeSampleSubscribersFromDynamoDB(): Promise<void> {
  if (!isDynamoDBConfigured()) return;
  const cache = getDynamoCache();
  if (cache.hasPurgedSampleSubscribers) return;
  cache.hasPurgedSampleSubscribers = true;
  try {
    const client = getDynamoDBClient();
    const command = new ScanCommand({
      TableName: getDynamoTableName(),
      FilterExpression: '#type = :sub OR begins_with(#id, :prefix) OR contains(#email, :ex)',
      ExpressionAttributeNames: {
        '#type': 'type',
        '#id': 'id',
        '#email': 'email',
      },
      ExpressionAttributeValues: {
        ':sub': 'subscriber',
        ':prefix': 'subscriber#',
        ':ex': 'example.com',
      },
    });
    const res = await client.send(command);
    if (res.Items && res.Items.length > 0) {
      for (const item of res.Items) {
        if (item.email && item.email.includes('example.com')) {
          await client.send(
            new DeleteCommand({
              TableName: getDynamoTableName(),
              Key: { id: item.id },
            })
          );
        }
      }
    }
  } catch {}
}

/**
 * Save notification settings to AWS DynamoDB
 */
export async function saveNotificationSettingsToDynamoDB(settings: Record<string, unknown>): Promise<boolean> {
  if (!isDynamoDBConfigured()) return false;
  try {
    const client = getDynamoDBClient();
    const command = new PutCommand({
      TableName: getDynamoTableName(),
      Item: {
        id: '__tmu_notification_settings',
        type: 'notification_settings',
        ...settings,
        updatedAt: new Date().toISOString(),
      },
    });
    await client.send(command);
    return true;
  } catch (error) {
    console.warn('DynamoDB saveNotificationSettings Notice:', error);
    return false;
  }
}

/**
 * Fetch notification settings from AWS DynamoDB
 */
export async function getNotificationSettingsFromDynamoDB(): Promise<Record<string, unknown> | null> {
  if (!isDynamoDBConfigured()) return null;
  try {
    const client = getDynamoDBClient();
    const command = new GetCommand({
      TableName: getDynamoTableName(),
      Key: { id: '__tmu_notification_settings' },
    });
    const res = await client.send(command);
    if (res.Item) {
      return res.Item as Record<string, unknown>;
    }
  } catch (error) {
    console.warn('DynamoDB getNotificationSettings Notice:', error);
  }
  return null;
}

/**
 * Save notification logs to AWS DynamoDB
 */
export async function saveNotificationLogsToDynamoDB(logs: Record<string, unknown>[]): Promise<boolean> {
  if (!isDynamoDBConfigured()) return false;
  try {
    const client = getDynamoDBClient();
    const command = new PutCommand({
      TableName: getDynamoTableName(),
      Item: {
        id: '__tmu_notification_logs',
        type: 'notification_logs',
        logs: (logs || []).slice(0, 100),
        updatedAt: new Date().toISOString(),
      },
    });
    await client.send(command);
    return true;
  } catch (error) {
    console.warn('DynamoDB saveNotificationLogs Notice:', error);
    return false;
  }
}

/**
 * Fetch notification logs from AWS DynamoDB
 */
export async function getNotificationLogsFromDynamoDB(): Promise<Record<string, unknown>[] | null> {
  if (!isDynamoDBConfigured()) return null;
  try {
    const client = getDynamoDBClient();
    const command = new GetCommand({
      TableName: getDynamoTableName(),
      Key: { id: '__tmu_notification_logs' },
    });
    const res = await client.send(command);
    if (res.Item && Array.isArray(res.Item.logs)) {
      return res.Item.logs as Record<string, unknown>[];
    }
  } catch (error) {
    console.warn('DynamoDB getNotificationLogs Notice:', error);
  }
  return null;
}

/**
 * Reset all views and likes to 0 across all blogs in AWS DynamoDB
 */
export async function resetAllStatsInDynamoDB(force = false): Promise<boolean> {
  if (!isDynamoDBConfigured()) return false;
  try {
    const client = getDynamoDBClient();

    if (!force) {
      const marker = await client.send(
        new GetCommand({
          TableName: getDynamoTableName(),
          Key: { id: '__tmu_stats_reset_v2' },
        })
      );
      if (marker.Item) {
        return true;
      }
    }

    console.log('[DynamoDB] Performing reset of all views and likes to 0...');
    const allItems: any[] = [];
    let lastEvaluatedKey: Record<string, any> | undefined = undefined;
    do {
      const scanRes: any = await client.send(
        new ScanCommand({
          TableName: getDynamoTableName(),
          ExclusiveStartKey: lastEvaluatedKey,
        })
      );
      if (scanRes.Items) allItems.push(...scanRes.Items);
      lastEvaluatedKey = scanRes.LastEvaluatedKey;
    } while (lastEvaluatedKey);

    if (allItems.length > 0) {
      const blogs = (allItems as BlogPost[]).filter((b) => isBlogItem(b));
      for (const b of blogs) {
        try {
          await client.send(
            new UpdateCommand({
              TableName: getDynamoTableName(),
              Key: { id: b.id },
              UpdateExpression: 'SET views = :zero, likes = :zero',
              ExpressionAttributeValues: {
                ':zero': 0,
              },
            })
          );
        } catch (updateErr) {
          console.warn(`Failed to reset stats for blog ${b.id}:`, updateErr);
        }
      }
    }

    // Set the reset marker item in DynamoDB so it runs only once
    await client.send(
      new PutCommand({
        TableName: getDynamoTableName(),
        Item: {
          id: '__tmu_stats_reset_v2',
          type: 'stats_reset_marker',
          resetAt: new Date().toISOString(),
        },
      })
    );

    invalidateDynamoBlogCaches();
    return true;
  } catch (error) {
    console.error('DynamoDB resetAllStats Error:', error);
    return false;
  }
}

// =====================================================================
// COMMENTS PERSISTENCE (DynamoDB)
// =====================================================================

export async function getAllCommentsFromDynamoDB(options?: { bypassCache?: boolean }): Promise<Comment[] | null> {
  if (!isDynamoDBConfigured()) return null;
  const cache = getDynamoCache();
  const now = Date.now();
  if (!options?.bypassCache && cache.comments && cache.comments.expiresAt > now) {
    return cache.comments.data;
  }
  if (!options?.bypassCache && cache.commentsInFlight) {
    return cache.commentsInFlight;
  }

  const runScan = async (): Promise<Comment[] | null> => {
    try {
      const client = getDynamoDBClient();
      const allItems: any[] = [];
      let lastEvaluatedKey: Record<string, any> | undefined = undefined;

      do {
        const command: ScanCommand = new ScanCommand({
          TableName: getDynamoTableName(),
          FilterExpression: '#type = :c OR begins_with(#id, :prefix)',
          ExpressionAttributeNames: {
            '#type': 'type',
            '#id': 'id',
          },
          ExpressionAttributeValues: {
            ':c': 'comment',
            ':prefix': 'comment#',
          },
          ExclusiveStartKey: lastEvaluatedKey,
        });
        const res = await client.send(command);
        if (res.Items) {
          allItems.push(...res.Items);
        }
        lastEvaluatedKey = res.LastEvaluatedKey;
      } while (lastEvaluatedKey);

      const result = (allItems as any[])
        .filter((item) => item && item.content && item.postSlug)
        .map((item) => ({
          id: String(item.commentId || String(item.id).replace(/^comment#/, '')),
          postSlug: String(item.postSlug),
          parentId: item.parentId ? String(item.parentId) : null,
          authorName: String(item.authorName || 'Anonymous Thinker'),
          authorEmail: item.authorEmail ? String(item.authorEmail) : '',
          authorAvatar: String(
            item.authorAvatar ||
              `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(item.authorName || 'User')}`
          ),
          content: String(item.content),
          createdAt: String(item.createdAt || new Date().toISOString().split('T')[0]),
          likes: Number(item.likes || 0),
          status: (item.status || 'approved') as Comment['status'],
          isAuthorReply: Boolean(item.isAuthorReply),
        }))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      cache.comments = { data: result, expiresAt: Date.now() + LIST_CACHE_TTL_MS };
      return result;
    } catch (error) {
      console.warn('DynamoDB getAllComments Notice:', error);
      return null;
    } finally {
      cache.commentsInFlight = null;
    }
  };

  const promise = runScan();
  if (!options?.bypassCache) {
    cache.commentsInFlight = promise;
  }
  return promise;
}

export async function saveCommentToDynamoDB(comment: Comment): Promise<boolean> {
  if (!isDynamoDBConfigured() || !comment || !comment.id) return false;
  try {
    const client = getDynamoDBClient();
    const rawId = String(comment.id).replace(/^comment#/, '');
    const dynamoId = `comment#${rawId}`;
    await client.send(
      new PutCommand({
        TableName: getDynamoTableName(),
        Item: {
          ...comment,
          id: dynamoId,
          commentId: rawId,
          type: 'comment',
          updatedAt: new Date().toISOString(),
        },
      })
    );
    getDynamoCache().comments = null;
    return true;
  } catch (error) {
    console.error(`DynamoDB saveComment Error for ${comment.id}:`, error);
    return false;
  }
}

export async function updateCommentInDynamoDB(
  id: string,
  updates: Partial<Comment>
): Promise<Comment | null> {
  if (!isDynamoDBConfigured() || !id) return null;
  try {
    const rawId = String(id).replace(/^comment#/, '');
    const dynamoId = `comment#${rawId}`;
    const client = getDynamoDBClient();
    const existing = await client.send(
      new GetCommand({
        TableName: getDynamoTableName(),
        Key: { id: dynamoId },
      })
    );
    if (!existing.Item) return null;

    const merged: any = {
      ...existing.Item,
      ...updates,
      id: dynamoId,
      commentId: rawId,
      type: 'comment',
      updatedAt: new Date().toISOString(),
    };
    await client.send(
      new PutCommand({
        TableName: getDynamoTableName(),
        Item: merged,
      })
    );
    getDynamoCache().comments = null;
    return {
      ...merged,
      id: rawId,
    } as Comment;
  } catch (error) {
    console.error(`DynamoDB updateComment Error for ${id}:`, error);
    return null;
  }
}

export async function deleteCommentFromDynamoDB(id: string): Promise<boolean> {
  if (!isDynamoDBConfigured() || !id) return false;
  try {
    const rawId = String(id).replace(/^comment#/, '');
    const client = getDynamoDBClient();
    await client.send(
      new DeleteCommand({
        TableName: getDynamoTableName(),
        Key: { id: `comment#${rawId}` },
      })
    );
    getDynamoCache().comments = null;
    return true;
  } catch (error) {
    console.error(`DynamoDB deleteComment Error for ${id}:`, error);
    return false;
  }
}

// =====================================================================
// DAILY TIME-SERIES ANALYTICS (DynamoDB)
// =====================================================================

export function getIstDateParts(date: Date = new Date()): {
  dateStr: string;
  hourStr: string;
  weekday: string;
} {
  try {
    const dateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
    const hourStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      hour12: false,
    })
      .format(date)
      .slice(0, 2)
      .replace('24', '00');
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      weekday: 'long',
    }).format(date);
    return { dateStr, hourStr, weekday };
  } catch {
    const iso = date.toISOString();
    return {
      dateStr: iso.slice(0, 10),
      hourStr: iso.slice(11, 13),
      weekday: 'Monday',
    };
  }
}

const analyticsSkeletonDates = new Set<string>();

async function ensureDailyAnalyticsSkeleton(dateStr: string): Promise<void> {
  if (analyticsSkeletonDates.has(dateStr)) return;
  const client = getDynamoDBClient();
  const id = `analytics#${dateStr}`;
  try {
    await client.send(
      new PutCommand({
        TableName: getDynamoTableName(),
        Item: {
          id,
          type: 'analytics_day',
          date: dateStr,
          views: 0,
          likes: 0,
          comments: 0,
          pages: {},
          pageTitles: {},
          countries: {},
          devices: {},
          os: {},
          browsers: {},
          referrers: {},
          hours: {},
          categories: {},
          tags: {},
          updatedAt: new Date().toISOString(),
        },
        ConditionExpression: 'attribute_not_exists(id)',
      })
    );
    analyticsSkeletonDates.add(dateStr);
  } catch (err: any) {
    if (err?.name === 'ConditionalCheckFailedException') {
      analyticsSkeletonDates.add(dateStr);
    }
  }
}

export async function recordPageViewAnalyticsInDynamoDB(event: {
  path: string;
  title?: string;
  visitorId?: string;
  countryKey?: string; // e.g. "IN|India"
  device?: string;
  os?: string;
  browser?: string;
  referrer?: string;
  category?: string;
  tags?: string[];
}): Promise<boolean> {
  if (!isDynamoDBConfigured()) return false;

  try {
    const { dateStr, hourStr } = getIstDateParts();
    await ensureDailyAnalyticsSkeleton(dateStr);

    const client = getDynamoDBClient();
    const id = `analytics#${dateStr}`;

    const exprNames: Record<string, string> = {
      '#views': 'views',
      '#updatedAt': 'updatedAt',
    };
    const exprValues: Record<string, any> = {
      ':zero': 0,
      ':one': 1,
      ':now': new Date().toISOString(),
    };
    const setClauses: string[] = [
      '#views = if_not_exists(#views, :zero) + :one',
      '#updatedAt = :now',
    ];

    let idx = 0;
    const addMapIncrement = (mapAttr: string, keyValue?: string) => {
      const cleanKey = String(keyValue || '').trim().slice(0, 180);
      if (!cleanKey) return;
      const mAlias = `#m${idx}`;
      const kAlias = `#k${idx}`;
      exprNames[mAlias] = mapAttr;
      exprNames[kAlias] = cleanKey;
      setClauses.push(`${mAlias}.${kAlias} = if_not_exists(${mAlias}.${kAlias}, :zero) + :one`);
      idx++;
    };

    const cleanPath = String(event.path || '/').split('?')[0].slice(0, 180) || '/';
    addMapIncrement('pages', cleanPath);

    if (event.title) {
      const mAlias = `#m${idx}`;
      const kAlias = `#k${idx}`;
      const vAlias = `:t${idx}`;
      exprNames[mAlias] = 'pageTitles';
      exprNames[kAlias] = cleanPath;
      exprValues[vAlias] = String(event.title).trim().slice(0, 180);
      setClauses.push(`${mAlias}.${kAlias} = ${vAlias}`);
      idx++;
    }

    addMapIncrement('countries', event.countryKey || 'Unknown|Unknown');
    addMapIncrement('devices', event.device || 'Desktop');
    addMapIncrement('os', event.os || 'Other');
    addMapIncrement('browsers', event.browser || 'Other');
    addMapIncrement('referrers', event.referrer || 'Direct');
    addMapIncrement('hours', hourStr);

    if (event.category) {
      addMapIncrement('categories', event.category);
    }

    if (Array.isArray(event.tags)) {
      const uniqueTags = Array.from(new Set(event.tags.map((t) => String(t).trim()).filter(Boolean))).slice(0, 10);
      for (const tag of uniqueTags) {
        addMapIncrement('tags', tag);
      }
    }

    let updateExpression = `SET ${setClauses.join(', ')}`;
    if (event.visitorId && event.visitorId.trim()) {
      exprNames['#visitorIds'] = 'visitorIds';
      exprValues[':vset'] = new Set([String(event.visitorId).trim().slice(0, 64)]);
      updateExpression += ' ADD #visitorIds :vset';
    }

    const tableName = getDynamoTableName();
    try {
      await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { id },
          UpdateExpression: updateExpression,
          ExpressionAttributeNames: exprNames,
          ExpressionAttributeValues: exprValues,
        })
      );
    } catch (updateErr) {
      // Self-heal if day skeleton was missing or an older record lacked a map attribute / had non-Set visitorIds
      analyticsSkeletonDates.delete(dateStr);
      const existingRes = await client.send(
        new GetCommand({ TableName: tableName, Key: { id } })
      );
      if (!existingRes.Item) {
        await ensureDailyAnalyticsSkeleton(dateStr);
      } else {
        const raw = existingRes.Item as Record<string, any>;
        const existingVisitors: string[] = Array.isArray(raw.visitorIds)
          ? raw.visitorIds.map(String).filter(Boolean)
          : raw.visitorIds instanceof Set
            ? Array.from(raw.visitorIds).map(String).filter(Boolean)
            : [];
        const repairedItem: Record<string, any> = {
          ...raw,
          id,
          type: 'analytics_day',
          date: raw.date || dateStr,
          views: Number(raw.views || 0),
          likes: Number(raw.likes || 0),
          comments: Number(raw.comments || 0),
          pages: raw.pages && typeof raw.pages === 'object' ? raw.pages : {},
          pageTitles: raw.pageTitles && typeof raw.pageTitles === 'object' ? raw.pageTitles : {},
          countries: raw.countries && typeof raw.countries === 'object' ? raw.countries : {},
          devices: raw.devices && typeof raw.devices === 'object' ? raw.devices : {},
          os: raw.os && typeof raw.os === 'object' ? raw.os : {},
          browsers: raw.browsers && typeof raw.browsers === 'object' ? raw.browsers : {},
          referrers: raw.referrers && typeof raw.referrers === 'object' ? raw.referrers : {},
          hours: raw.hours && typeof raw.hours === 'object' ? raw.hours : {},
          categories: raw.categories && typeof raw.categories === 'object' ? raw.categories : {},
          tags: raw.tags && typeof raw.tags === 'object' ? raw.tags : {},
        };
        if (existingVisitors.length > 0) {
          repairedItem.visitorIds = new Set(existingVisitors);
        } else {
          delete repairedItem.visitorIds;
        }
        await client.send(new PutCommand({ TableName: tableName, Item: repairedItem }));
      }
      // Retry the atomic increment after repair
      await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { id },
          UpdateExpression: updateExpression,
          ExpressionAttributeNames: exprNames,
          ExpressionAttributeValues: exprValues,
        })
      );
      void updateErr;
    }
    invalidateDynamoAnalyticsCache();

    return true;
  } catch (error) {
    console.warn('DynamoDB recordPageViewAnalytics notice:', error);
    return false;
  }
}

export async function recordEngagementAnalyticsInDynamoDB(
  metric: 'likes' | 'comments',
  delta: number = 1
): Promise<boolean> {
  if (!isDynamoDBConfigured() || !delta) return false;
  try {
    const { dateStr } = getIstDateParts();
    await ensureDailyAnalyticsSkeleton(dateStr);
    const client = getDynamoDBClient();
    const id = `analytics#${dateStr}`;

    if (delta > 0) {
      await client.send(
        new UpdateCommand({
          TableName: getDynamoTableName(),
          Key: { id },
          UpdateExpression: 'SET #m = if_not_exists(#m, :zero) + :delta, #updatedAt = :now',
          ExpressionAttributeNames: {
            '#m': metric,
            '#updatedAt': 'updatedAt',
          },
          ExpressionAttributeValues: {
            ':zero': 0,
            ':delta': delta,
            ':now': new Date().toISOString(),
          },
        })
      );
    } else {
      const current = await client.send(
        new GetCommand({ TableName: getDynamoTableName(), Key: { id } })
      );
      const currVal = Number(current.Item?.[metric] || 0);
      const nextVal = Math.max(0, currVal + delta);
      await client.send(
        new UpdateCommand({
          TableName: getDynamoTableName(),
          Key: { id },
          UpdateExpression: 'SET #m = :val, #updatedAt = :now',
          ExpressionAttributeNames: {
            '#m': metric,
            '#updatedAt': 'updatedAt',
          },
          ExpressionAttributeValues: {
            ':val': nextVal,
            ':now': new Date().toISOString(),
          },
        })
      );
    }
    invalidateDynamoAnalyticsCache();
    return true;
  } catch (error) {
    console.warn(`DynamoDB recordEngagementAnalytics (${metric}) notice:`, error);
    return false;
  }
}

export async function getAllAnalyticsDaysFromDynamoDB(options?: { bypassCache?: boolean }): Promise<DailyAnalyticsRecord[] | null> {
  if (!isDynamoDBConfigured()) return null;
  const cache = getDynamoCache();
  const now = Date.now();
  if (!options?.bypassCache && cache.analyticsDays && cache.analyticsDays.expiresAt > now) {
    return cache.analyticsDays.data;
  }
  if (!options?.bypassCache && cache.analyticsDaysInFlight) {
    return cache.analyticsDaysInFlight;
  }

  const runScan = async (): Promise<DailyAnalyticsRecord[] | null> => {
    try {
      const client = getDynamoDBClient();
      const allItems: any[] = [];
      let lastEvaluatedKey: Record<string, any> | undefined = undefined;

      do {
        const command: ScanCommand = new ScanCommand({
          TableName: getDynamoTableName(),
          FilterExpression: '#type = :t OR begins_with(#id, :prefix)',
          ExpressionAttributeNames: {
            '#type': 'type',
            '#id': 'id',
          },
          ExpressionAttributeValues: {
            ':t': 'analytics_day',
            ':prefix': 'analytics#',
          },
          ExclusiveStartKey: lastEvaluatedKey,
        });
        const res = await client.send(command);
        if (res.Items) {
          allItems.push(...res.Items);
        }
        lastEvaluatedKey = res.LastEvaluatedKey;
      } while (lastEvaluatedKey);

      const result = allItems.map((item) => {
        const rawVisitors = item.visitorIds;
        const visitorIds: string[] = Array.isArray(rawVisitors)
          ? rawVisitors.map(String)
          : rawVisitors instanceof Set
            ? Array.from(rawVisitors).map(String)
            : [];

        return {
          id: String(item.id),
          date: String(item.date || String(item.id).replace(/^analytics#/, '')),
          views: Number(item.views || 0),
          likes: Number(item.likes || 0),
          comments: Number(item.comments || 0),
          visitorIds,
          pages: (item.pages && typeof item.pages === 'object' ? item.pages : {}) as Record<string, number>,
          pageTitles: (item.pageTitles && typeof item.pageTitles === 'object' ? item.pageTitles : {}) as Record<string, string>,
          countries: (item.countries && typeof item.countries === 'object' ? item.countries : {}) as Record<string, number>,
          devices: (item.devices && typeof item.devices === 'object' ? item.devices : {}) as Record<string, number>,
          os: (item.os && typeof item.os === 'object' ? item.os : {}) as Record<string, number>,
          browsers: (item.browsers && typeof item.browsers === 'object' ? item.browsers : {}) as Record<string, number>,
          referrers: (item.referrers && typeof item.referrers === 'object' ? item.referrers : {}) as Record<string, number>,
          hours: (item.hours && typeof item.hours === 'object' ? item.hours : {}) as Record<string, number>,
          categories: (item.categories && typeof item.categories === 'object' ? item.categories : {}) as Record<string, number>,
          tags: (item.tags && typeof item.tags === 'object' ? item.tags : {}) as Record<string, number>,
        };
      });

      cache.analyticsDays = { data: result, expiresAt: Date.now() + LIST_CACHE_TTL_MS };
      return result;
    } catch (error) {
      console.warn('DynamoDB getAllAnalyticsDays notice:', error);
      return null;
    } finally {
      cache.analyticsDaysInFlight = null;
    }
  };

  const promise = runScan();
  if (!options?.bypassCache) {
    cache.analyticsDaysInFlight = promise;
  }
  return promise;
}

// =====================================================================
// EMAIL CAMPAIGNS & OPEN/CLICK TRACKING (DynamoDB)
// =====================================================================

export async function saveEmailCampaignToDynamoDB(campaign: EmailCampaign): Promise<boolean> {
  if (!isDynamoDBConfigured() || !campaign || !campaign.id) return false;
  try {
    const client = getDynamoDBClient();
    const id = campaign.id.startsWith('campaign#') ? campaign.id : `campaign#${campaign.id}`;
    const item: any = {
      ...campaign,
      id,
      type: 'email_campaign',
      updatedAt: new Date().toISOString(),
    };
    await client.send(
      new PutCommand({
        TableName: getDynamoTableName(),
        Item: item,
      })
    );
    getDynamoCache().campaigns = null;
    return true;
  } catch (error) {
    console.warn(`DynamoDB saveEmailCampaign notice for ${campaign.id}:`, error);
    return false;
  }
}

export async function getAllEmailCampaignsFromDynamoDB(options?: { bypassCache?: boolean }): Promise<EmailCampaign[] | null> {
  if (!isDynamoDBConfigured()) return null;
  const cache = getDynamoCache();
  const now = Date.now();
  if (!options?.bypassCache && cache.campaigns && cache.campaigns.expiresAt > now) {
    return cache.campaigns.data;
  }
  if (!options?.bypassCache && cache.campaignsInFlight) {
    return cache.campaignsInFlight;
  }

  const runScan = async (): Promise<EmailCampaign[] | null> => {
    try {
      const client = getDynamoDBClient();
      const allItems: any[] = [];
      let lastEvaluatedKey: Record<string, any> | undefined = undefined;

      do {
        const command: ScanCommand = new ScanCommand({
          TableName: getDynamoTableName(),
          FilterExpression: '#type = :t OR begins_with(#id, :prefix)',
          ExpressionAttributeNames: {
            '#type': 'type',
            '#id': 'id',
          },
          ExpressionAttributeValues: {
            ':t': 'email_campaign',
            ':prefix': 'campaign#',
          },
          ExclusiveStartKey: lastEvaluatedKey,
        });
        const res = await client.send(command);
        if (res.Items) {
          allItems.push(...res.Items);
        }
        lastEvaluatedKey = res.LastEvaluatedKey;
      } while (lastEvaluatedKey);

      const result = allItems
        .map((item) => {
          const openedArr = Array.isArray(item.openedBy)
            ? item.openedBy.map(String)
            : item.openedBy instanceof Set
              ? Array.from(item.openedBy).map(String)
              : [];
          const clickedArr = Array.isArray(item.clickedBy)
            ? item.clickedBy.map(String)
            : item.clickedBy instanceof Set
              ? Array.from(item.clickedBy).map(String)
              : [];
          return {
            id: String(item.id),
            blogId: item.blogId ? String(item.blogId) : undefined,
            blogSlug: String(item.blogSlug || ''),
            blogTitle: String(item.blogTitle || 'Untitled Newsletter'),
            sentAt: String(item.sentAt || new Date().toISOString()),
            recipientCount: Number(item.recipientCount || 0),
            sentCount: Number(item.sentCount || 0),
            failedCount: Number(item.failedCount || 0),
            opens: Math.max(Number(item.opens || 0), openedArr.length),
            clicks: Math.max(Number(item.clicks || 0), clickedArr.length),
            openedBy: openedArr,
            clickedBy: clickedArr,
            status: (item.status || 'sent') as EmailCampaign['status'],
          };
        })
        .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime());

      cache.campaigns = { data: result, expiresAt: Date.now() + LIST_CACHE_TTL_MS };
      return result;
    } catch (error) {
      console.warn('DynamoDB getAllEmailCampaigns notice:', error);
      return null;
    } finally {
      cache.campaignsInFlight = null;
    }
  };

  const promise = runScan();
  if (!options?.bypassCache) {
    cache.campaignsInFlight = promise;
  }
  return promise;
}

export async function recordEmailCampaignEventInDynamoDB(
  campaignId: string,
  eventType: 'open' | 'click',
  recipientHash?: string
): Promise<boolean> {
  if (!isDynamoDBConfigured() || !campaignId) return false;
  try {
    const client = getDynamoDBClient();
    const id = campaignId.startsWith('campaign#') ? campaignId : `campaign#${campaignId}`;
    const countField = eventType === 'open' ? 'opens' : 'clicks';
    const setField = eventType === 'open' ? 'openedBy' : 'clickedBy';

    const exprNames: Record<string, string> = {
      '#cnt': countField,
      '#updatedAt': 'updatedAt',
    };
    const exprValues: Record<string, any> = {
      ':zero': 0,
      ':one': 1,
      ':now': new Date().toISOString(),
    };
    let updateExpression = 'SET #cnt = if_not_exists(#cnt, :zero) + :one, #updatedAt = :now';

    if (recipientHash && recipientHash.trim()) {
      exprNames['#set'] = setField;
      exprValues[':rset'] = new Set([String(recipientHash).trim().slice(0, 64)]);
      updateExpression += ' ADD #set :rset';
    }

    await client.send(
      new UpdateCommand({
        TableName: getDynamoTableName(),
        Key: { id },
        UpdateExpression: updateExpression,
        ExpressionAttributeNames: exprNames,
        ExpressionAttributeValues: exprValues,
        ConditionExpression: 'attribute_exists(id)',
      })
    );
    getDynamoCache().campaigns = null;
    return true;
  } catch (error) {
    console.warn(`DynamoDB recordEmailCampaignEvent (${eventType}) notice:`, error);
    return false;
  }
}

// =====================================================================
// ADMIN AUTH PASSWORD PERSISTENCE (DynamoDB)
// =====================================================================

export async function getAdminAuthFromDynamoDB(): Promise<{
  passwordHash: string;
  isCustom: boolean;
  updatedAt: string;
} | null> {
  if (!isDynamoDBConfigured()) return null;
  try {
    const client = getDynamoDBClient();
    const res = await client.send(
      new GetCommand({
        TableName: getDynamoTableName(),
        Key: { id: '__tmu_admin_auth' },
      })
    );
    if (res.Item && res.Item.passwordHash) {
      return {
        passwordHash: String(res.Item.passwordHash),
        isCustom: Boolean(res.Item.isCustom),
        updatedAt: String(res.Item.updatedAt || new Date().toISOString()),
      };
    }
  } catch (error) {
    console.warn('DynamoDB getAdminAuth notice:', error);
  }
  return null;
}

export async function saveAdminAuthToDynamoDB(config: {
  passwordHash: string;
  isCustom: boolean;
  updatedAt: string;
}): Promise<boolean> {
  if (!isDynamoDBConfigured() || !config?.passwordHash) return false;
  try {
    const client = getDynamoDBClient();
    await client.send(
      new PutCommand({
        TableName: getDynamoTableName(),
        Item: {
          id: '__tmu_admin_auth',
          type: 'admin_auth',
          passwordHash: config.passwordHash,
          isCustom: config.isCustom,
          updatedAt: config.updatedAt,
        },
      })
    );
    return true;
  } catch (error) {
    console.warn('DynamoDB saveAdminAuth notice:', error);
    return false;
  }
}

export async function removeHomepageVisitsFromDynamoDB(): Promise<{
  daysUpdated: number;
  viewsRemoved: number;
}> {
  if (!isDynamoDBConfigured()) return { daysUpdated: 0, viewsRemoved: 0 };
  let daysUpdated = 0;
  let viewsRemoved = 0;
  try {
    const client = getDynamoDBClient();
    const tableName = getDynamoTableName();
    const days = await getAllAnalyticsDaysFromDynamoDB({ bypassCache: true });
    if (!days || days.length === 0) return { daysUpdated: 0, viewsRemoved: 0 };

    for (const day of days) {
      const homeViews = Number(day.pages?.['/'] || 0);
      if (homeViews <= 0) continue;

      const remainingViews = Math.max(0, Number(day.views || 0) - homeViews);
      viewsRemoved += homeViews;
      daysUpdated++;

      const updatedPages = { ...(day.pages || {}) };
      delete updatedPages['/'];
      const updatedTitles = { ...(day.pageTitles || {}) };
      delete updatedTitles['/'];

      if (remainingViews === 0) {
        // All recorded views on this day were homepage visits — reset day cleanly
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: {
              id: day.id,
              type: 'analytics_day',
              date: day.date,
              views: 0,
              likes: day.likes || 0,
              comments: day.comments || 0,
              pages: updatedPages,
              pageTitles: updatedTitles,
              countries: {},
              devices: {},
              os: {},
              browsers: {},
              referrers: {},
              hours: {},
              categories: day.categories || {},
              tags: day.tags || {},
              updatedAt: new Date().toISOString(),
            },
          })
        );
      } else {
        const scaledCountries = scaleCountMapToTotal(day.countries, remainingViews);
        const scaledDevices = scaleCountMapToTotal(day.devices, remainingViews);
        const scaledOs = scaleCountMapToTotal(day.os, remainingViews);
        const scaledBrowsers = scaleCountMapToTotal(day.browsers, remainingViews);
        const scaledReferrers = scaleCountMapToTotal(day.referrers, remainingViews);
        const scaledHours = scaleCountMapToTotal(day.hours, remainingViews);

        const existingVisitors = Array.isArray(day.visitorIds) ? day.visitorIds.filter(Boolean) : [];
        const shouldTrimVisitors = existingVisitors.length > remainingViews;
        const trimmedVisitors = shouldTrimVisitors
          ? existingVisitors.slice(0, remainingViews)
          : existingVisitors;

        const exprNames: Record<string, string> = {
          '#views': 'views',
          '#pages': 'pages',
          '#titles': 'pageTitles',
          '#countries': 'countries',
          '#devices': 'devices',
          '#os': 'os',
          '#browsers': 'browsers',
          '#referrers': 'referrers',
          '#hours': 'hours',
          '#updatedAt': 'updatedAt',
        };
        const exprValues: Record<string, any> = {
          ':v': remainingViews,
          ':p': updatedPages,
          ':t': updatedTitles,
          ':c': scaledCountries,
          ':d': scaledDevices,
          ':o': scaledOs,
          ':b': scaledBrowsers,
          ':r': scaledReferrers,
          ':h': scaledHours,
          ':now': new Date().toISOString(),
        };
        let updateExpr =
          'SET #views = :v, #pages = :p, #titles = :t, #countries = :c, #devices = :d, #os = :o, #browsers = :b, #referrers = :r, #hours = :h, #updatedAt = :now';

        if (shouldTrimVisitors && trimmedVisitors.length > 0) {
          exprNames['#visitorIds'] = 'visitorIds';
          exprValues[':vids'] = new Set(trimmedVisitors);
          updateExpr += ', #visitorIds = :vids';
        }

        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { id: day.id },
            UpdateExpression: updateExpr,
            ExpressionAttributeNames: exprNames,
            ExpressionAttributeValues: exprValues,
          })
        );
      }
    }
  } catch (error) {
    console.warn('DynamoDB removeHomepageVisits notice:', error);
  }
  invalidateDynamoAnalyticsCache();
  return { daysUpdated, viewsRemoved };
}
