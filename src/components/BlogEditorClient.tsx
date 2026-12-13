'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BlogPost, ArticleStatus } from '@/types/blog';
import { CATEGORIES } from '@/data/categories';
import { TipTapEditor } from '@/components/TipTapEditor';
import { useToast } from '@/context/ToastContext';
import { ClientStorage } from '@/lib/client-storage';
import { formatDate, formatDateDDMMYYYY, parseDate } from '@/lib/date-utils';
import {
  ArrowLeft,
  Save,
  Send,
  Image as ImageIcon,
  Sparkles,
  Lock,
  Upload,
  Check,
  CheckCircle2,
  RefreshCw,
  User,
  Trash2,
  Eye,
  Calendar,
  Clock,
  Layers,
  Search,
  History,
  Heart,
  FileText,
} from 'lucide-react';

interface BlogEditorClientProps {
  initialPost?: BlogPost | null;
  isEditing?: boolean;
  postId?: string;
}

function toInputDateFormat(dateStr?: string): string {
  if (!dateStr) {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  const d = parseDate(dateStr);
  if (isNaN(d.getTime())) {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatHumanDate(dateStr?: string): string {
  if (!dateStr) return 'Not selected';
  const d = parseDate(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function isBackdated(dateStr?: string): boolean {
  if (!dateStr) return false;
  const d = parseDate(dateStr);
  if (isNaN(d.getTime())) return false;
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return d.getTime() < todayStart.getTime();
}

/**
 * Resizes and compresses an image file to a lightweight, high-definition data URL (~35KB-60KB).
 * Fully compatible with desktop browsers, iPhone (Safari/iOS), and Android devices.
 */
async function optimizeImageFile(
  file: File,
  maxWidth = 1200,
  maxHeight = 675,
  quality = 0.78
): Promise<string> {
  // If SVG, read directly as data URL without rasterization
  if (file.type === 'image/svg+xml') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error('Failed to read SVG file'));
      reader.readAsDataURL(file);
    });
  }

  // Helper to draw canvas to compressed data URL with fallback
  const canvasToDataUrl = (canvas: HTMLCanvasElement, q: number): string => {
    try {
      const webp = canvas.toDataURL('image/webp', q);
      if (webp && webp.startsWith('data:image/webp')) {
        return webp;
      }
    } catch {}
    try {
      const jpeg = canvas.toDataURL('image/jpeg', q);
      if (jpeg && jpeg.startsWith('data:image/jpeg')) {
        return jpeg;
      }
    } catch {}
    return canvas.toDataURL('image/png');
  };

  // Helper to compute fitted dimensions maintaining aspect ratio within maxWidth x maxHeight
  const calculateDimensions = (srcWidth: number, srcHeight: number) => {
    let width = srcWidth;
    let height = srcHeight;

    if (width > maxWidth) {
      height = Math.round((height * maxWidth) / width);
      width = maxWidth;
    }
    if (height > maxHeight * 1.5) {
      width = Math.round((width * (maxHeight * 1.5)) / height);
      height = Math.round(maxHeight * 1.5);
    }
    return { width, height };
  };

  // 1. Modern fast path: createImageBitmap (Supported in modern iOS/Android/Desktop browsers)
  if (typeof window !== 'undefined' && typeof window.createImageBitmap === 'function') {
    try {
      const bitmap = await window.createImageBitmap(file);
      const { width, height } = calculateDimensions(bitmap.width, bitmap.height);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, width, height);
        bitmap.close();

        let result = canvasToDataUrl(canvas, quality);
        // If image is still larger than 90KB, do a quick second pass at 960px width
        if (result.length > 120000 && width > 960) {
          const smallCanvas = document.createElement('canvas');
          const sW = 960;
          const sH = Math.round((height * 960) / width);
          smallCanvas.width = sW;
          smallCanvas.height = sH;
          const sCtx = smallCanvas.getContext('2d');
          if (sCtx) {
            sCtx.imageSmoothingEnabled = true;
            sCtx.imageSmoothingQuality = 'high';
            sCtx.drawImage(canvas, 0, 0, sW, sH);
            result = canvasToDataUrl(smallCanvas, 0.72);
          }
        }
        return result;
      }
    } catch (e) {
      console.warn('createImageBitmap failed, trying Image fallback:', e);
    }
  }

  // 2. Standard fallback: HTMLImageElement + ObjectURL
  return new Promise((resolve, reject) => {
    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(file);
    } catch {}

    if (!objectUrl) {
      const reader = new FileReader();
      reader.onload = () => resolve((reader.result as string) || '');
      reader.onerror = () => reject(new Error('Could not read image file'));
      reader.readAsDataURL(file);
      return;
    }

    const img = new Image();
    const cleanup = () => {
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {}
      }
    };

    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        if (!srcW || !srcH) {
          cleanup();
          reject(new Error('Invalid image dimensions'));
          return;
        }

        const { width, height } = calculateDimensions(srcW, srcH);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup();
          reject(new Error('Could not get canvas context'));
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);
        cleanup();

        const result = canvasToDataUrl(canvas, quality);
        resolve(result);
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    img.onerror = () => {
      cleanup();
      reject(new Error('Could not load image file'));
    };

    img.src = objectUrl;
  });
}

export function BlogEditorClient({ initialPost, isEditing = false, postId }: BlogEditorClientProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [coverUploading, setCoverUploading] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const coverFileInputRef = useRef<HTMLInputElement>(null);
  const avatarFileInputRef = useRef<HTMLInputElement>(null);
  const [lastAutosave, setLastAutosave] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [activeMobileTab, setActiveMobileTab] = useState<'content' | 'settings'>('content');
  const isLoadedRef = useRef(false);
  const hasRestoredDraftRef = useRef(false);
  const hasUnsavedChangesRef = useRef(false);

  const draftStorageKey = isEditing && (postId || (initialPost && (initialPost.id || initialPost.slug)))
    ? `tmu_draft_edit_${postId || (initialPost && (initialPost.id || initialPost.slug))}`
    : 'tmu_draft_new';

  // Form State
  const [title, setTitle] = useState(initialPost?.title || '');
  const [subtitle, setSubtitle] = useState(initialPost?.subtitle || '');
  const [slug, setSlug] = useState(initialPost?.slug || '');
  const [category, setCategory] = useState<string>(initialPost?.category || 'Personal Finance');
  const [subcategory, setSubcategory] = useState<string>(initialPost?.subcategory || '');
  const initialTags = Array.isArray(initialPost?.tags)
    ? initialPost.tags.join(', ')
    : typeof initialPost?.tags === 'string'
      ? initialPost.tags
      : 'Wealth, Discipline';
  const [tagsInput, setTagsInput] = useState(initialTags);
  const [coverImage, setCoverImage] = useState(initialPost?.coverImage || '/images/financial-independence.svg');
  const [coverCaption, setCoverCaption] = useState(initialPost?.coverCaption || '');
  const [excerpt, setExcerpt] = useState(initialPost?.excerpt || '');
  const [content, setContent] = useState(initialPost?.content || '');
  const [authorName, setAuthorName] = useState(initialPost?.author?.name || 'Gaurav Kumar Singh');
  const [authorRole, setAuthorRole] = useState(initialPost?.author?.role || 'Founder & Author');
  const [authorAvatar, setAuthorAvatar] = useState(initialPost?.author?.avatar ?? '/images/gaurav-kumar-singh.jpg');
  const [authorBio, setAuthorBio] = useState(initialPost?.author?.bio || 'Writer focused on personal finance systems, insurance awareness, and behavioural economics.');
  const [showAuthorPhoto, setShowAuthorPhoto] = useState(initialPost?.author?.showPhoto !== false);
  const [status, setStatus] = useState<ArticleStatus>(initialPost?.status || 'published');
  const [featured, setFeatured] = useState(Boolean(initialPost?.featured));
  const [editorsPick, setEditorsPick] = useState(Boolean(initialPost?.editorsPick));
  const [scheduledAt, setScheduledAt] = useState(initialPost?.scheduledAt || '');
  const [publishedAt, setPublishedAt] = useState<string>(() => {
    return toInputDateFormat(initialPost?.publishedAt);
  });

  // SEO
  const [metaTitle, setMetaTitle] = useState(initialPost?.seo?.metaTitle || '');
  const [metaDescription, setMetaDescription] = useState(initialPost?.seo?.metaDescription || '');

  const handleQuickDate = (preset: 'today' | 'yesterday' | '2024' | '2023' | '2022' | '2021' | '2020') => {
    const today = new Date();
    if (preset === 'today') {
      setPublishedAt(toInputDateFormat());
    } else if (preset === 'yesterday') {
      const y = new Date(today.getTime() - 24 * 60 * 60 * 1000);
      setPublishedAt(toInputDateFormat(y.toISOString()));
    } else {
      setPublishedAt(`${preset}-01-15`);
    }
  };

  useEffect(() => {
    if (hasRestoredDraftRef.current) return;
    hasRestoredDraftRef.current = true;

    setIsAuthenticated(ClientStorage.isAdminAuthenticated());
    const lookupKey = postId || (initialPost ? initialPost.id || initialPost.slug : '');
    const custom = lookupKey ? ClientStorage.getCustomBlog(lookupKey) : null;

    // Server post (initialPost from DynamoDB) is authoritative unless local custom is strictly newer
    const serverTs = initialPost?.updatedAt ? Date.parse(initialPost.updatedAt) : 0;
    const customTs = custom?.updatedAt ? Date.parse(custom.updatedAt) : 0;
    const useCustom = Boolean(
      custom &&
      custom.content?.trim() &&
      (!initialPost || !initialPost.content?.trim() || (customTs > 0 && serverTs > 0 && customTs > serverTs + 2000))
    );
    const post = useCustom ? custom : (initialPost || custom);

    if (initialPost && custom && !useCustom && initialPost.content?.trim()) {
      // Purge stale local override so older device edits don't shadow newer desktop/cloud edits
      ClientStorage.removeCustomBlog(lookupKey);
    }

    const applyPostFieldsToState = (p: BlogPost) => {
      setTitle(p.title || '');
      setSubtitle(p.subtitle || '');
      setSlug(p.slug || '');
      setCategory(p.category || 'Personal Finance');
      setSubcategory(p.subcategory || '');
      const pTags = Array.isArray(p.tags)
        ? p.tags.join(', ')
        : typeof p.tags === 'string'
          ? p.tags
          : '';
      setTagsInput(pTags);
      setCoverImage(p.coverImage || '/images/financial-independence.svg');
      setCoverCaption(p.coverCaption || '');
      setExcerpt(p.excerpt || '');
      let resolvedContent = p.content || '';
      if (!resolvedContent.trim()) {
        try {
          const backupKeys = [
            lookupKey ? `tmu_backup_${lookupKey}` : null,
            p.id ? `tmu_backup_${p.id}` : null,
            p.slug ? `tmu_backup_${p.slug}` : null,
            lookupKey ? `tmu_draft_edit_${lookupKey}` : null,
            'tmu_last_saved_article',
            'tmu_draft_new',
          ].filter(Boolean) as string[];

          for (const bk of backupKeys) {
            const raw = localStorage.getItem(bk);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed && parsed.content && parsed.content.trim()) {
                if (
                  parsed.id === p.id ||
                  parsed.slug === p.slug ||
                  (parsed.title && p.title && parsed.title.toLowerCase() === p.title.toLowerCase())
                ) {
                  resolvedContent = parsed.content;
                  break;
                }
              }
            }
          }
        } catch {}
      }
      setContent(resolvedContent);
      if (p.author && typeof p.author === 'object') {
        setAuthorName(p.author.name || 'Gaurav Kumar Singh');
        setAuthorRole(p.author.role || 'Founder & Author');
        setAuthorAvatar(p.author.avatar || '/images/gaurav-kumar-singh.jpg');
        setAuthorBio(p.author.bio || '');
        setShowAuthorPhoto(p.author.showPhoto !== false);
      }
      setStatus(p.status || 'published');
      setFeatured(Boolean(p.featured));
      setEditorsPick(Boolean(p.editorsPick));
      if (p.publishedAt) setPublishedAt(toInputDateFormat(p.publishedAt));
      if (p.scheduledAt) setScheduledAt(p.scheduledAt);
      if (p.seo && typeof p.seo === 'object') {
        setMetaTitle(p.seo.metaTitle || '');
        setMetaDescription(p.seo.metaDescription || '');
      }
    };

    if (post) {
      applyPostFieldsToState(post);
    }

    // Check for auto-saved draft in browser storage — ONLY restore if newer than the saved cloud/server version!
    let restoredLocalDraft = false;
    try {
      const savedDraftRaw = localStorage.getItem(draftStorageKey);
      if (savedDraftRaw) {
        const draft = JSON.parse(savedDraftRaw);
        const hasDraftData = Boolean(
          draft && (
            draft.title ||
            draft.content ||
            draft.subtitle ||
            (draft.coverImage && !draft.coverImage.includes('financial-independence.svg'))
          )
        );
        const draftTs = draft?.savedAt ? Date.parse(draft.savedAt) : 0;
        const postTs = post?.updatedAt ? Date.parse(post.updatedAt) : 0;
        // If server/cloud post was updated AFTER this device's local draft, discard the stale local draft!
        const isDraftNewerThanPost = !post || !post.content?.trim() || (postTs === 0 ? true : draftTs > postTs + 2000);

        if (hasDraftData && isDraftNewerThanPost) {
          const isDiffFromPost =
            !post ||
            draft.title !== post.title ||
            draft.content !== post.content ||
            draft.subtitle !== post.subtitle ||
            draft.coverImage !== post.coverImage;
          if (isDiffFromPost) {
            if (draft.title !== undefined) setTitle(draft.title);
            if (draft.subtitle !== undefined) setSubtitle(draft.subtitle);
            if (draft.slug !== undefined) setSlug(draft.slug);
            if (draft.category !== undefined) setCategory(draft.category);
            if (draft.subcategory !== undefined) setSubcategory(draft.subcategory);
            if (draft.tagsInput !== undefined) setTagsInput(draft.tagsInput);
            if (draft.coverImage !== undefined) setCoverImage(draft.coverImage);
            if (draft.coverCaption !== undefined) setCoverCaption(draft.coverCaption);
            if (draft.excerpt !== undefined) setExcerpt(draft.excerpt);
            if (draft.content !== undefined) setContent(draft.content);
            if (draft.authorName !== undefined) setAuthorName(draft.authorName);
            if (draft.authorRole !== undefined) setAuthorRole(draft.authorRole);
            if (draft.authorAvatar !== undefined) setAuthorAvatar(draft.authorAvatar);
            if (draft.authorBio !== undefined) setAuthorBio(draft.authorBio);
            if (draft.showAuthorPhoto !== undefined) setShowAuthorPhoto(draft.showAuthorPhoto);
            if (draft.status !== undefined) setStatus(draft.status);
            if (draft.featured !== undefined) setFeatured(draft.featured);
            if (draft.editorsPick !== undefined) setEditorsPick(draft.editorsPick);
            if (draft.publishedAt !== undefined) setPublishedAt(draft.publishedAt);
            if (draft.scheduledAt !== undefined) setScheduledAt(draft.scheduledAt);
            if (draft.metaTitle !== undefined) setMetaTitle(draft.metaTitle);
            if (draft.metaDescription !== undefined) setMetaDescription(draft.metaDescription);
            if (draft.savedAt) {
              setLastAutosave(new Date(draft.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
            }
            setRestoredFromDraft(true);
            restoredLocalDraft = true;
          }
        } else if (hasDraftData && !isDraftNewerThanPost) {
          // Discard outdated local draft so edits from other devices take effect immediately
          localStorage.removeItem(draftStorageKey);
        }
      }
    } catch (err) {
      console.warn('Draft restoration error:', err);
    } finally {
      setTimeout(() => {
        isLoadedRef.current = true;
      }, 500);
    }

    // Revalidate against live DynamoDB endpoint when editing so router cache/bfcache never serves stale formatting
    if (isEditing && lookupKey && !restoredLocalDraft) {
      const creds = ClientStorage.getDynamoCreds();
      const headers: Record<string, string> = {};
      if (creds) headers['x-dynamo-creds'] = JSON.stringify(creds);
      fetch(`/api/blogs/${encodeURIComponent(lookupKey)}?t=${Date.now()}`, { cache: 'no-store', headers })
        .then((res) => (res.ok ? res.json() : null))
        .then((fresh: BlogPost | null) => {
          if (fresh && fresh.id && fresh.content && fresh.content.trim() && !hasUnsavedChangesRef.current) {
            const freshTs = fresh.updatedAt ? Date.parse(fresh.updatedAt) : 0;
            const loadedTs = post?.updatedAt ? Date.parse(post.updatedAt) : 0;
            if (freshTs > loadedTs || (!post?.content?.trim() && fresh.content.trim())) {
              isLoadedRef.current = false;
              applyPostFieldsToState(fresh);
              ClientStorage.removeCustomBlog(lookupKey);
              setHasUnsavedChanges(false);
              setTimeout(() => {
                isLoadedRef.current = true;
              }, 100);
            }
          }
        })
        .catch(() => {});
    }
  }, [initialPost, postId, draftStorageKey]);

  // Auto-save draft to localStorage whenever fields change
  useEffect(() => {
    if (!isLoadedRef.current) return;

    const hasMeaningfulContent = Boolean(
      title.trim() ||
      (content.trim() && content !== '<p>Start writing your high-impact blog article...</p>') ||
      subtitle.trim() ||
      (coverImage && !coverImage.includes('financial-independence.svg'))
    );

    if (!hasMeaningfulContent) return;

    hasUnsavedChangesRef.current = true;
    setHasUnsavedChanges(true);

    const timer = setTimeout(() => {
      try {
        const draftPayload = {
          savedAt: new Date().toISOString(),
          title,
          subtitle,
          slug,
          category,
          subcategory,
          tagsInput,
          coverImage,
          coverCaption,
          excerpt,
          content,
          authorName,
          authorRole,
          authorAvatar,
          authorBio,
          showAuthorPhoto,
          status,
          featured,
          editorsPick,
          publishedAt,
          scheduledAt,
          metaTitle,
          metaDescription,
        };
        localStorage.setItem(draftStorageKey, JSON.stringify(draftPayload));
        setLastAutosave(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      } catch (err) {
        console.warn('Draft auto-save notice:', err);
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [
    title,
    subtitle,
    slug,
    category,
    subcategory,
    tagsInput,
    coverImage,
    coverCaption,
    excerpt,
    content,
    authorName,
    authorRole,
    authorAvatar,
    authorBio,
    showAuthorPhoto,
    status,
    featured,
    editorsPick,
    publishedAt,
    scheduledAt,
    metaTitle,
    metaDescription,
    draftStorageKey,
  ]);

  // Warn if user attempts to leave or refresh with unsaved changes
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // Handle discarding draft
  const handleDiscardDraft = () => {
    if (!confirm('Discard your auto-saved draft and reset to original content?')) return;
    try {
      localStorage.removeItem(draftStorageKey);
      setRestoredFromDraft(false);
      setHasUnsavedChanges(false);
      setLastAutosave(null);

      const post = initialPost;
      if (post) {
        setTitle(post.title || '');
        setSubtitle(post.subtitle || '');
        setSlug(post.slug || '');
        setCategory(post.category || 'Personal Finance');
        setSubcategory(post.subcategory || '');
        setTagsInput(Array.isArray(post.tags) ? post.tags.join(', ') : '');
        setCoverImage(post.coverImage || '/images/financial-independence.svg');
        setCoverCaption(post.coverCaption || '');
        setExcerpt(post.excerpt || '');
        setContent(post.content || '');
      } else {
        setTitle('');
        setSubtitle('');
        setSlug('');
        setContent('');
        setExcerpt('');
        setTagsInput('Wealth, Discipline');
        setCoverImage('/images/financial-independence.svg');
      }
      showToast('Auto-saved draft discarded', 'info');
    } catch {}
  };

  // Selected category info
  const selectedCatObj = CATEGORIES.find(
    (c) => c.name.toLowerCase() === (category || '').toLowerCase()
  );

  // Auto-generate slug from title
  useEffect(() => {
    if (!isEditing && title) {
      const generated = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)+/g, '');
      setSlug(generated);
    }
  }, [title, isEditing]);

  const processCoverFile = async (file: File) => {
    if (!file) return;
    setCoverUploading(true);
    showToast('Optimizing cover image for web...', 'info');

    try {
      const optimizedDataUrl = await optimizeImageFile(file, 1200, 675, 0.78);
      if (optimizedDataUrl) {
        setCoverImage(optimizedDataUrl);
        hasUnsavedChangesRef.current = true;
    setHasUnsavedChanges(true);
        showToast('Cover image updated and optimized successfully!', 'success');
      } else {
        showToast('Could not optimize image. Please try another file.', 'error');
      }
    } catch (err) {
      console.warn('Cover upload error:', err);
      showToast('Failed to process image. Please try a JPG, PNG, or WebP photo.', 'error');
    } finally {
      setCoverUploading(false);
      if (coverFileInputRef.current) {
        coverFileInputRef.current.value = '';
      }
    }
  };

  const handleCoverUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processCoverFile(file);
    }
  };

  const handleAuthorAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setAvatarUploading(true);
    try {
      showToast('Optimizing author photo...', 'info');
      const optimizedDataUrl = await optimizeImageFile(file, 300, 300, 0.85);
      if (optimizedDataUrl) {
        setAuthorAvatar(optimizedDataUrl);
        setShowAuthorPhoto(true);
        hasUnsavedChangesRef.current = true;
    setHasUnsavedChanges(true);
        showToast('Author photo updated!', 'success');
      } else {
        showToast('Could not optimize photo. Please try another file.', 'error');
      }
    } catch (err) {
      console.warn('Avatar optimization error:', err);
      showToast('Failed to process author photo', 'error');
    } finally {
      setAvatarUploading(false);
      if (avatarFileInputRef.current) {
        avatarFileInputRef.current.value = '';
      }
    }
  };

  const handleSave = async (targetStatus?: ArticleStatus) => {
    if (!title.trim()) {
      showToast('Please provide an article title.', 'error');
      return;
    }

    const textOnly = content.replace(/<[^>]*>/g, '').trim();
    if (textOnly.length < 5) {
      const confirmEmpty = window.confirm(
        'Warning: The main article content appears to be empty! Are you sure you want to save or publish without any content?'
      );
      if (!confirmEmpty) {
        return;
      }
    }

    setSaving(true);
    const finalStatus = targetStatus || status;

    // Word count & reading time calculation
    const wordCount = content.replace(/<[^>]*>/g, '').split(/\s+/).filter(Boolean).length;
    const estMinutes = Math.max(1, Math.ceil(wordCount / 200));
    const readTime = `${estMinutes} min read`;

    const tagsArray = tagsInput.split(',').map((t) => t.trim()).filter(Boolean);

    const postPayload: Partial<BlogPost> = {
      title,
      subtitle: subtitle.trim() || undefined,
      slug: slug.trim(),
      category,
      subcategory: subcategory.trim() || undefined,
      tags: tagsArray,
      coverImage,
      coverCaption: coverCaption.trim() || undefined,
      excerpt: excerpt.trim() || subtitle.trim() || '',
      content,
      readTime,
      status: finalStatus,
      featured,
      editorsPick,
      publishedAt: formatDateDDMMYYYY(publishedAt),
      scheduledAt: finalStatus === 'scheduled' ? scheduledAt : undefined,
      author: {
        name: authorName,
        avatar: authorAvatar,
        role: authorRole,
        bio: authorBio,
        showPhoto: showAuthorPhoto,
      },
      seo: {
        metaTitle: metaTitle.trim() || undefined,
        metaDescription: metaDescription.trim() || undefined,
        canonicalUrl: `https://themindupgrade.in/blog/${slug.trim()}`,
      },
    };

    try {
      const targetId = (initialPost && initialPost.id) || postId;
      const url = isEditing && targetId ? `/api/blogs/${targetId}` : '/api/blogs';
      const method = isEditing ? 'PUT' : 'POST';

      const customCreds = ClientStorage.getDynamoCreds();
      const reqHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (customCreds) {
        reqHeaders['x-dynamo-creds'] = JSON.stringify(customCreds);
      }

      const res = await fetch(url, {
        method,
        headers: reqHeaders,
        body: JSON.stringify(postPayload),
      });

      if (res.ok) {
        let serverBlog: any = null;
        try {
          serverBlog = await res.json();
        } catch {}
        const finalId = (serverBlog && serverBlog.id) || targetId || String(Date.now());
        const savedRecord: BlogPost = {
          ...(initialPost || {}),
          ...postPayload,
          ...(serverBlog || {}),
          id: finalId,
          content: content, // Always preserve the author's full content in backup
          updatedAt: (serverBlog && serverBlog.updatedAt) || new Date().toISOString(),
        } as BlogPost;
        // Store emergency backup only (do not keep sticky custom override that could shadow edits on other devices)
        ClientStorage.saveBackupOnly(savedRecord);
        ClientStorage.removeCustomBlog(finalId);
        if (savedRecord.slug) ClientStorage.removeCustomBlog(savedRecord.slug);
        ClientStorage.clearCachedHeroPost();

        try {
          localStorage.removeItem(draftStorageKey);
        } catch {}
        setHasUnsavedChanges(false);
        setRestoredFromDraft(false);
        setLastAutosave(new Date().toLocaleTimeString());
        showToast(
          isEditing ? 'Article updated successfully!' : 'Article created successfully!',
          'success'
        );
        router.refresh();
        router.push('/admin');
      } else {
        // Fallback: Even if server returned error (e.g. offline/read-only), preserve local draft
        const savedRecord: BlogPost = {
          ...(initialPost || {}),
          ...postPayload,
          id: targetId || String(Date.now()),
          content: content,
        } as BlogPost;
        ClientStorage.saveBlog(savedRecord);
        try {
          localStorage.removeItem(draftStorageKey);
        } catch {}
        setHasUnsavedChanges(false);
        setRestoredFromDraft(false);
        setLastAutosave(new Date().toLocaleTimeString());
        showToast('Article saved to your browser storage!', 'success');
        router.push('/admin');
      }
    } catch {
      // Fallback for network issues
      const savedRecord: BlogPost = {
        ...(initialPost || {}),
        ...postPayload,
        id: (initialPost && initialPost.id) || postId || String(Date.now()),
        content: content,
      } as BlogPost;
      ClientStorage.saveBlog(savedRecord);
      try {
        localStorage.removeItem(draftStorageKey);
      } catch {}
      setHasUnsavedChanges(false);
      setRestoredFromDraft(false);
      showToast('Article saved locally (offline mode)', 'success');
      router.push('/admin');
    } finally {
      setSaving(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="container-custom py-20 text-center space-y-4">
        <Lock className="w-12 h-12 text-amberBrand mx-auto" />
        <h2 className="font-serif text-2xl font-bold text-navy-800 dark:text-offwhite">
          Admin Authentication Required
        </h2>
        <p className="text-xs text-charcoal-500">
          Please log into the Admin Portal before editing articles.
        </p>
        <Link
          href="/admin"
          className="inline-block px-5 py-2.5 rounded-xl bg-navy-800 text-white font-bold text-xs shadow-md"
        >
          Go to Admin Login &rarr;
        </Link>
      </div>
    );
  }

  return (
    <div className="container-custom py-8 pb-28 lg:pb-12 space-y-6">
      {/* Top Header & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-navy-700 pb-4">
        <div className="flex items-center gap-3">
          <Link
            href="/admin"
            className="p-2 rounded-xl bg-slate-100 dark:bg-navy-800 text-charcoal-700 dark:text-slate-300 hover:text-amberBrand transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="font-serif text-xl sm:text-2xl font-bold text-navy-800 dark:text-offwhite">
              {isEditing ? `Edit Article: ${title || 'Untitled'}` : 'Write New Publication'}
            </h1>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="flex items-center gap-1.5 text-xs text-charcoal-500 dark:text-slate-400">
                <span className={`w-2 h-2 rounded-full ${hasUnsavedChanges ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'}`} />
                {lastAutosave ? `Draft auto-saved at ${lastAutosave}` : 'Draft auto-save active'}
              </span>
              {restoredFromDraft && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amberBrand/20 text-amberBrand">
                  Draft Restored
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => handleSave('draft')}
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-navy-800 text-charcoal-700 dark:text-slate-300 hover:bg-slate-200 text-xs font-bold transition-all cursor-pointer"
          >
            Save as Draft
          </button>
          <button
            onClick={() => handleSave('published')}
            disabled={saving}
            className="px-5 py-2 rounded-xl bg-navy-800 hover:bg-navy-950 dark:bg-amberBrand dark:hover:bg-amberBrand/90 text-white dark:text-navy-950 font-bold text-xs shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{saving ? 'Publishing...' : 'Publish Article'}</span>
          </button>
        </div>
      </div>

      {/* Draft Restored Banner */}
      {restoredFromDraft && (
        <div className="p-3.5 px-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs flex items-center justify-between gap-4 text-amber-900 dark:text-amber-200 animate-fade-in shadow-sm">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-4 h-4 text-amberBrand shrink-0" />
            <div>
              <span className="font-bold">Auto-saved draft recovered!</span>{' '}
              <span className="opacity-90">
                Your unsaved content was preserved across page refresh (last saved at {lastAutosave || 'recently'}).
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDiscardDraft}
            className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-100 font-bold text-xs transition-colors shrink-0 cursor-pointer"
          >
            Discard Draft
          </button>
        </div>
      )}

      {/* Mobile & Tablet Mode Tab Switcher (< lg screens) */}
      <div className="lg:hidden flex items-center p-1 bg-slate-100 dark:bg-navy-950 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-xs">
        <button
          type="button"
          onClick={() => setActiveMobileTab('content')}
          className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeMobileTab === 'content'
              ? 'bg-white dark:bg-navy-800 text-navy-900 dark:text-amberBrand shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-navy-900 dark:hover:text-offwhite'
          }`}
        >
          <FileText className="w-4 h-4 text-amberBrand" />
          <span>Article Content</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveMobileTab('settings')}
          className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeMobileTab === 'settings'
              ? 'bg-white dark:bg-navy-800 text-navy-900 dark:text-amberBrand shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-navy-900 dark:hover:text-offwhite'
          }`}
        >
          <ImageIcon className="w-4 h-4 text-amberBrand" />
          <span>Cover &amp; Settings</span>
          {coverImage && coverImage.startsWith('data:') && (
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
          )}
        </button>
      </div>

      {/* Editor Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        
        {/* Main Writing Column (8 cols on desktop, responsive tab on mobile/tablet) */}
        <div className={`space-y-5 lg:col-span-8 ${activeMobileTab === 'content' ? 'block' : 'hidden lg:block'}`}>
          {/* Title */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-slateBrand dark:text-slate-400 uppercase tracking-wider">
              Article Headline *
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. The 50/30/20 Rule: A Practical Guide to Building Long-Term Wealth"
              className="w-full font-serif text-xl sm:text-2xl font-bold p-3.5 rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand"
            />
          </div>

          {/* Subtitle / Excerpt */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-slateBrand dark:text-slate-400 uppercase tracking-wider">
              Subtitle / Lead Excerpt
            </label>
            <textarea
              rows={2}
              value={subtitle}
              onChange={(e) => {
                const val = e.target.value;
                setSubtitle(val);
                if (!excerpt || excerpt === subtitle) {
                  setExcerpt(val);
                }
              }}
              placeholder="A concise, high-leverage summary that hooks thoughtful readers..."
              className="w-full text-xs sm:text-sm p-3 rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand"
            />
          </div>

          {/* Rich Content Editor */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-slateBrand dark:text-slate-400 uppercase tracking-wider">
              Publication Body (TipTap Rich Text)
            </label>
            <TipTapEditor content={content} onChange={setContent} />

            {/* Automatic Signoff Banner Notice */}
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-xs flex flex-col sm:flex-row items-center justify-between gap-4 text-amber-900 dark:text-amber-200 mt-2">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-amberBrand/20 flex items-center justify-center shrink-0">
                  <Heart className="w-4 h-4 text-amberBrand fill-current" />
                </div>
                <div>
                  <p className="font-bold text-navy-900 dark:text-offwhite text-xs">
                    Automatic End-of-Article Engagement Footer Attached
                  </p>
                  <p className="opacity-90 mt-0.5 text-[11px] leading-relaxed">
                    The &ldquo;Like and Subscribe&rdquo; banner and closing prompt (&ldquo;If you found this article valuable, please don&apos;t forget to Like and Subscribe...&rdquo;) will automatically appear at the bottom of this article on the live website. You do not need to paste or add them into the body text.
                  </p>
                </div>
              </div>
              <div className="shrink-0 hidden md:block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/like-subscribe-banner.png"
                  alt="Banner preview"
                  className="h-7 w-auto rounded-lg shadow-xs opacity-90 border border-amber-500/30"
                />
              </div>
            </div>
          </div>

          {/* SEO Meta Box */}
          <div className="p-5 rounded-2xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 space-y-3">
            <div className="flex items-center gap-2 border-b border-slate-100 dark:border-navy-800 pb-2">
              <Search className="w-4 h-4 text-amberBrand" />
              <h3 className="font-serif text-sm font-bold text-navy-800 dark:text-offwhite">
                Search Engine Optimization (SEO) Metadata
              </h3>
            </div>
            <div className="space-y-2">
              <input
                type="text"
                value={metaTitle}
                onChange={(e) => setMetaTitle(e.target.value)}
                placeholder="Custom SEO Title (defaults to article headline if empty)"
                className="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand"
              />
              <textarea
                rows={2}
                value={metaDescription}
                onChange={(e) => setMetaDescription(e.target.value)}
                placeholder="Meta Description (150–160 characters for Google Search snippets)"
                className="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand"
              />
            </div>
          </div>
        </div>

        {/* Sidebar Settings Column (4 cols on desktop, responsive tab on mobile/tablet) */}
        <div className={`space-y-5 lg:col-span-4 ${activeMobileTab === 'settings' ? 'block' : 'hidden lg:block'}`}>
          
          {/* Featured Cover Image */}
          <div className="p-5 rounded-2xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 space-y-3 shadow-editorial">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-navy-800 pb-2">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-amberBrand" />
                <h3 className="font-serif text-sm font-bold text-navy-800 dark:text-offwhite">
                  Featured Cover Image
                </h3>
              </div>
              <span className="text-[10px] text-amberBrand font-semibold font-sans">
                16:9 ratio (1200×675 px)
              </span>
            </div>

            <div className="space-y-3">
              {/* Preview with Drag & Drop */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const file = e.dataTransfer.files?.[0];
                  if (file) processCoverFile(file);
                }}
                className="relative h-48 sm:h-52 rounded-xl overflow-hidden bg-slate-100 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 group"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={coverImage}
                  alt="Cover preview"
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                {coverUploading ? (
                  <div className="absolute inset-0 bg-navy-950/85 flex flex-col items-center justify-center gap-2 text-amberBrand z-10">
                    <RefreshCw className="w-6 h-6 animate-spin text-amberBrand" />
                    <span className="text-xs font-bold">Optimizing for Web &amp; Mobile...</span>
                  </div>
                ) : (
                  <div className="absolute inset-0 bg-navy-950/25 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <span className="px-3 py-1.5 rounded-lg bg-navy-900/90 text-white text-xs font-medium backdrop-blur-xs">
                      Drag &amp; drop new image or tap upload below
                    </span>
                  </div>
                )}
              </div>

              {/* Status info */}
              {coverImage.startsWith('data:') ? (
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs">
                  <span className="flex items-center gap-1.5 font-medium">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    Custom cover uploaded (~{Math.round(coverImage.length * 0.75 / 1024)} KB)
                  </span>
                  <button
                    type="button"
                    onClick={() => setCoverImage('/images/financial-independence.svg')}
                    className="text-xs text-rose-500 hover:text-rose-600 dark:text-rose-400 font-semibold underline cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
              ) : (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Current: <span className="font-mono text-[10px]">{coverImage}</span>
                </div>
              )}

              {/* Upload Button */}
              <button
                type="button"
                onClick={() => coverFileInputRef.current?.click()}
                disabled={coverUploading}
                className="w-full flex items-center justify-center gap-2 p-3 sm:p-3.5 rounded-xl border-2 border-dashed border-amberBrand/60 hover:border-amberBrand bg-amberBrand/10 hover:bg-amberBrand/15 text-xs sm:text-sm font-bold text-navy-900 dark:text-amberBrand transition-all cursor-pointer shadow-xs active:scale-[0.99] disabled:opacity-50"
              >
                {coverUploading ? (
                  <>
                    <RefreshCw className="w-4 h-4 text-amberBrand animate-spin" />
                    <span>Processing Image...</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4 text-amberBrand" />
                    <span>{coverImage.startsWith('data:') ? 'Change Cover Photo' : 'Upload Image from Device'}</span>
                  </>
                )}
              </button>
              <input
                ref={coverFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/jpg,image/webp,image/gif,image/svg+xml,image/*"
                onChange={handleCoverUpload}
                className="hidden"
              />

              {/* Direct Image URL input (visible when not using base64) */}
              {!coverImage.startsWith('data:') && (
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slateBrand dark:text-slate-400 block mb-1">
                    Or Paste Image URL
                  </label>
                  <input
                    type="text"
                    value={coverImage}
                    onChange={(e) => setCoverImage(e.target.value)}
                    placeholder="https://... or /images/..."
                    className="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-[11px] font-mono text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand"
                  />
                </div>
              )}

              {/* Quick Preset Illustrations */}
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-slateBrand dark:text-slate-400 block mb-1">
                  Quick Presets
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCoverImage('/images/financial-independence.svg')}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-navy-800 hover:border-amberBrand bg-slate-50 dark:bg-navy-950 text-[10px] font-medium text-navy-800 dark:text-slate-300 truncate transition-colors text-center cursor-pointer"
                  >
                    Finance
                  </button>
                  <button
                    type="button"
                    onClick={() => setCoverImage('/images/insurance-guide.svg')}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-navy-800 hover:border-amberBrand bg-slate-50 dark:bg-navy-950 text-[10px] font-medium text-navy-800 dark:text-slate-300 truncate transition-colors text-center cursor-pointer"
                  >
                    Insurance
                  </button>
                  <button
                    type="button"
                    onClick={() => setCoverImage('/images/second-order-thinking.svg')}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-navy-800 hover:border-amberBrand bg-slate-50 dark:bg-navy-950 text-[10px] font-medium text-navy-800 dark:text-slate-300 truncate transition-colors text-center cursor-pointer"
                  >
                    Psychology
                  </button>
                </div>
              </div>

              {/* Caption */}
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-slateBrand dark:text-slate-400 block mb-1">
                  Cover Caption
                </label>
                <input
                  type="text"
                  value={coverCaption}
                  onChange={(e) => setCoverCaption(e.target.value)}
                  placeholder="Optional image attribution or caption..."
                  className="w-full p-2 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-[11px] text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand"
                />
              </div>
            </div>
          </div>

          {/* Publication Status & Visibility */}
          <div className="p-5 rounded-2xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 space-y-3 shadow-editorial">
            <h3 className="font-serif text-sm font-bold text-navy-800 dark:text-offwhite border-b border-slate-100 dark:border-navy-800 pb-2">
              Publishing Controls
            </h3>
            
            <div className="space-y-2">
              <div>
                <label className="text-[11px] font-bold text-slateBrand dark:text-slate-400 block mb-1">
                  Article Status
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ArticleStatus)}
                  className="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs font-semibold text-navy-800 dark:text-offwhite"
                >
                  <option value="published">Published</option>
                  <option value="draft">Draft</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="in_review">In Review</option>
                  <option value="archived">Archived</option>
                </select>
              </div>

              {status === 'scheduled' && (
                <div>
                  <label className="text-[11px] font-bold text-slateBrand dark:text-slate-400 block mb-1">
                    Scheduled Publish Date &amp; Time
                  </label>
                  <input
                    type="datetime-local"
                    value={scheduledAt}
                    onChange={(e) => setScheduledAt(e.target.value)}
                    className="w-full p-2 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs text-navy-800 dark:text-offwhite"
                  />
                </div>
              )}

              <div className="flex items-center gap-3 pt-2">
                <label className="flex items-center gap-2 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={featured}
                    onChange={(e) => setFeatured(e.target.checked)}
                    className="rounded border-navy-700 text-amberBrand"
                  />
                  <span className="font-medium text-navy-800 dark:text-offwhite">
                    Featured Story (Hero Banner)
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={editorsPick}
                    onChange={(e) => setEditorsPick(e.target.checked)}
                    className="rounded border-navy-700 text-amberBrand"
                  />
                  <span className="font-medium text-navy-800 dark:text-offwhite">Editor&apos;s Pick</span>
                </label>
              </div>
            </div>
          </div>

          {/* Manual Date & WordPress Backdating */}
          <div className="p-5 rounded-2xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 space-y-3 shadow-editorial">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-navy-800 pb-2">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-amberBrand" />
                <h3 className="font-serif text-sm font-bold text-navy-800 dark:text-offwhite">
                  Publication Date
                </h3>
              </div>
              {isBackdated(publishedAt) ? (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 border border-amberBrand/30 flex items-center gap-1">
                  <Clock className="w-2.5 h-2.5" />
                  <span>Backdated</span>
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-300">
                  Current
                </span>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-bold text-slateBrand dark:text-slate-400 block mb-1">
                  Select or Enter Date
                </label>
                <input
                  type="date"
                  value={publishedAt}
                  onChange={(e) => setPublishedAt(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs font-semibold text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand cursor-pointer"
                />
              </div>

              {/* Formatted Date Preview */}
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-navy-950/70 border border-slate-100 dark:border-navy-800/80 text-xs flex items-center justify-between">
                <span className="text-charcoal-500 dark:text-slate-400 text-[11px]">Displays on site:</span>
                <span className="font-bold text-navy-800 dark:text-offwhite text-[11px]">
                  {formatDate(publishedAt)}
                </span>
              </div>

              {/* Quick Preset Buttons for Fast Backdating */}
              <div className="space-y-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slateBrand dark:text-slate-400 block">
                  Quick Presets:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleQuickDate('today')}
                    className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-slate-100 dark:bg-navy-800 hover:bg-amberBrand hover:text-navy-950 text-charcoal-700 dark:text-slate-300 transition-colors cursor-pointer"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickDate('yesterday')}
                    className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-slate-100 dark:bg-navy-800 hover:bg-amberBrand hover:text-navy-950 text-charcoal-700 dark:text-slate-300 transition-colors cursor-pointer"
                  >
                    Yesterday
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickDate('2024')}
                    className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-slate-100 dark:bg-navy-800 hover:bg-amberBrand hover:text-navy-950 text-charcoal-700 dark:text-slate-300 transition-colors cursor-pointer"
                  >
                    2024
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickDate('2023')}
                    className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-slate-100 dark:bg-navy-800 hover:bg-amberBrand hover:text-navy-950 text-charcoal-700 dark:text-slate-300 transition-colors cursor-pointer"
                  >
                    2023
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickDate('2022')}
                    className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-slate-100 dark:bg-navy-800 hover:bg-amberBrand hover:text-navy-950 text-charcoal-700 dark:text-slate-300 transition-colors cursor-pointer"
                  >
                    2022
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickDate('2021')}
                    className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-slate-100 dark:bg-navy-800 hover:bg-amberBrand hover:text-navy-950 text-charcoal-700 dark:text-slate-300 transition-colors cursor-pointer"
                  >
                    2021
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickDate('2020')}
                    className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-slate-100 dark:bg-navy-800 hover:bg-amberBrand hover:text-navy-950 text-charcoal-700 dark:text-slate-300 transition-colors cursor-pointer"
                  >
                    2020
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Taxonomy: Category & Subcategory */}
          <div className="p-5 rounded-2xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 space-y-3 shadow-editorial">
            <h3 className="font-serif text-sm font-bold text-navy-800 dark:text-offwhite border-b border-slate-100 dark:border-navy-800 pb-2">
              Domain &amp; Taxonomy
            </h3>

            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-bold text-slateBrand dark:text-slate-400 block mb-1">
                  Primary Category
                </label>
                <select
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value);
                    setSubcategory('');
                  }}
                  className="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs font-semibold text-navy-800 dark:text-offwhite"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat.slug} value={cat.name}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              {selectedCatObj && selectedCatObj.subcategories.length > 0 && (
                <div>
                  <label className="text-[11px] font-bold text-slateBrand dark:text-slate-400 block mb-1">
                    Subcategory
                  </label>
                  <select
                    value={subcategory}
                    onChange={(e) => setSubcategory(e.target.value)}
                    className="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs font-semibold text-navy-800 dark:text-offwhite"
                  >
                    <option value="">Select Subcategory (Optional)</option>
                    {selectedCatObj.subcategories.map((sub) => (
                      <option key={sub.slug} value={sub.name}>
                        {sub.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="text-[11px] font-bold text-slateBrand dark:text-slate-400 block mb-1">
                  Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="Budgeting, Wealth, Mental Models"
                  className="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs text-navy-800 dark:text-offwhite"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slateBrand dark:text-slate-400 block mb-1">
                  URL Slug
                </label>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  className="w-full p-2 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs font-mono text-navy-800 dark:text-offwhite"
                />
              </div>
            </div>
          </div>

          {/* Author & Bylines */}
          <div className="p-5 rounded-2xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 space-y-3 shadow-editorial">
            <div className="flex items-center gap-2 border-b border-slate-100 dark:border-navy-800 pb-2">
              <User className="w-4 h-4 text-amberBrand" />
              <h3 className="font-serif text-sm font-bold text-navy-800 dark:text-offwhite">
                Author &amp; Bylines
              </h3>
            </div>
            <div className="space-y-2.5">
              <div>
                <label className="text-[11px] font-bold text-slateBrand dark:text-slate-400 block mb-1">
                  Author Name
                </label>
                <input
                  type="text"
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                  className="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs font-semibold text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slateBrand dark:text-slate-400 block mb-1">
                  Author Role
                </label>
                <input
                  type="text"
                  value={authorRole}
                  onChange={(e) => setAuthorRole(e.target.value)}
                  className="w-full p-2 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slateBrand dark:text-slate-400 block mb-1">
                  Author Bio
                </label>
                <textarea
                  rows={2}
                  value={authorBio}
                  onChange={(e) => setAuthorBio(e.target.value)}
                  className="w-full p-2 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand"
                />
              </div>
              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={showAuthorPhoto}
                    onChange={(e) => setShowAuthorPhoto(e.target.checked)}
                    className="rounded border-navy-700 text-amberBrand"
                  />
                  <span className="font-medium text-navy-800 dark:text-offwhite">Show Photo</span>
                </label>
                <button
                  type="button"
                  onClick={() => avatarFileInputRef.current?.click()}
                  disabled={avatarUploading}
                  className="text-[11px] font-bold text-amberBrand hover:underline cursor-pointer flex items-center gap-1 disabled:opacity-50"
                >
                  {avatarUploading ? (
                    <>
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      <span>Optimizing...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-3 h-3" />
                      <span>Upload Avatar</span>
                    </>
                  )}
                </button>
                <input
                  ref={avatarFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/jpg,image/webp,image/*"
                  onChange={handleAuthorAvatarUpload}
                  className="hidden"
                />
              </div>
            </div>
          </div>

        </div>

      </div>

      {/* Sticky Bottom Action Bar for Mobile & Tablet (< lg screens) */}
      <div className="fixed bottom-0 left-0 right-0 p-3 sm:p-3.5 bg-white/95 dark:bg-navy-950/95 backdrop-blur-md border-t border-slate-200 dark:border-navy-800 z-40 lg:hidden flex items-center justify-between gap-3 shadow-xl">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`w-2 h-2 rounded-full shrink-0 ${hasUnsavedChanges ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'}`} />
          <span className="text-[11px] font-medium text-charcoal-500 dark:text-slate-400 truncate">
            {saving ? 'Saving...' : hasUnsavedChanges ? 'Unsaved' : lastAutosave ? `Saved ${lastAutosave}` : 'Ready'}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleSave('draft')}
            disabled={saving}
            className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800 text-navy-800 dark:text-slate-300 font-bold text-xs transition-colors cursor-pointer"
          >
            Save Draft
          </button>
          <button
            type="button"
            onClick={() => handleSave('published')}
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-navy-800 hover:bg-navy-950 dark:bg-amberBrand dark:hover:bg-amberBrand/90 text-white dark:text-navy-950 font-bold text-xs shadow-md transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {saving ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Publishing...</span>
              </>
            ) : (
              <>
                <Send className="w-3.5 h-3.5" />
                <span>Publish</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
