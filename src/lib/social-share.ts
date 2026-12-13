export interface SocialSharePost {
  title: string;
  slug: string;
  coverImage?: string;
  category?: string;
  readTime?: string;
}

export function getCanonicalArticleUrl(slug: string): string {
  if (typeof window === 'undefined') {
    return `https://themindupgrade.in/blog/${slug}`;
  }
  return `${window.location.origin}/blog/${slug}`;
}

export function isMobileShareDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '');
}

export async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const input = document.createElement('textarea');
    input.value = text;
    input.setAttribute('readonly', 'true');
    input.style.position = 'fixed';
    input.style.opacity = '0';
    document.body.appendChild(input);
    input.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(input);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Share an article to X / Twitter attributing @the_MindUpgrade.
 */
export function shareToTwitter(post: SocialSharePost): void {
  const postUrl = getCanonicalArticleUrl(post.slug);
  const encodedUrl = encodeURIComponent(postUrl);
  const tweetText = encodeURIComponent(`"${post.title}" via @the_MindUpgrade`);
  const twUrl = `https://twitter.com/intent/tweet?url=${encodedUrl}&text=${tweetText}`;
  window.open(twUrl, '_blank', 'noopener,noreferrer');
}

/**
 * Share an article to LinkedIn:
 * - On mobile: uses the native OS Share Sheet (`navigator.share`) so readers tap LinkedIn
 *   to open directly inside the installed LinkedIn mobile app instead of mobile Safari/Chrome.
 *   Falls back to LinkedIn's Universal Link feed composer if `navigator.share` is unavailable.
 * - On desktop: opens LinkedIn's web share dialog in a new tab.
 */
export async function shareToLinkedIn(
  post: SocialSharePost,
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void
): Promise<void> {
  const postUrl = getCanonicalArticleUrl(post.slug);
  const encodedUrl = encodeURIComponent(postUrl);
  const webShareUrl = `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`;

  if (isMobileShareDevice()) {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: post.title,
          text: `"${post.title}" — The Mind Upgrade`,
          url: postUrl,
        });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }

    // Fallback when native share sheet isn't supported: use LinkedIn's Universal Link feed composer
    const mobileFeedUrl = `https://www.linkedin.com/feed/?shareActive=true&mini=true&text=${encodeURIComponent(
      `${post.title}\n\n${postUrl}`
    )}`;
    showToast?.('Opening LinkedIn post composer...', 'info');
    window.location.href = mobileFeedUrl;
    return;
  }

  window.open(webShareUrl, '_blank', 'noopener,noreferrer');
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let currentLine = '';

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    if (ctx.measureText(testLine).width <= maxWidth) {
      currentLine = testLine;
    } else {
      if (currentLine) {
        lines.push(currentLine);
        if (lines.length >= maxLines) {
          lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[.,!?;:\s]+$/, '')}...`;
          return lines;
        }
      }
      currentLine = word;
    }
  }
  if (currentLine && lines.length < maxLines) {
    lines.push(currentLine);
  }
  return lines;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function loadImageWithTimeout(src: string, timeoutMs = 1500): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src || typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(img);
      }
    };
    img.onerror = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    };
    img.src = src;
  });
}

function renderStoryCanvas(
  post: SocialSharePost,
  coverImg: HTMLImageElement | null
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Deep Navy editorial background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, 1080, 1920);
  bgGrad.addColorStop(0, '#0E1724');
  bgGrad.addColorStop(0.55, '#14243A');
  bgGrad.addColorStop(1, '#0B1320');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 1080, 1920);

  // Subtle ambient Amber glow
  const glow = ctx.createRadialGradient(540, 380, 60, 540, 380, 620);
  glow.addColorStop(0, 'rgba(229, 166, 75, 0.18)');
  glow.addColorStop(1, 'rgba(229, 166, 75, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1080, 1920);

  // Top brand masthead
  ctx.fillStyle = '#E5A64B';
  ctx.font = 'bold 28px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('THE MIND UPGRADE', 540, 220);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
  ctx.font = '500 22px Inter, system-ui, sans-serif';
  ctx.fillText('themindupgrade.in', 540, 260);

  // Card Container
  const cardX = 90;
  const cardY = 330;
  const cardW = 900;
  const cardH = 1180;
  ctx.save();
  drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 44);
  ctx.fillStyle = '#182A44';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(229, 166, 75, 0.35)';
  ctx.stroke();
  ctx.restore();

  // Cover Image inside top of Card
  let textStartY = cardY + 120;
  if (coverImg && coverImg.width > 0 && coverImg.height > 0) {
    const imgX = cardX + 44;
    const imgY = cardY + 44;
    const imgW = cardW - 88;
    const imgH = 520;
    ctx.save();
    drawRoundedRectPath(ctx, imgX, imgY, imgW, imgH, 30);
    ctx.clip();

    // Center-crop cover image cleanly
    const imgRatio = coverImg.width / coverImg.height;
    const boxRatio = imgW / imgH;
    let drawW = imgW;
    let drawH = imgH;
    let drawX = imgX;
    let drawY = imgY;
    if (imgRatio > boxRatio) {
      drawW = imgH * imgRatio;
      drawX = imgX - (drawW - imgW) / 2;
    } else {
      drawH = imgW / imgRatio;
      drawY = imgY - (drawH - imgH) / 2;
    }
    ctx.drawImage(coverImg, drawX, drawY, drawW, drawH);
    ctx.restore();
    textStartY = imgY + imgH + 74;
  }

  // Category Pill
  ctx.textAlign = 'left';
  const catText = (post.category || 'FEATURED READ').toUpperCase();
  ctx.font = 'bold 24px Inter, system-ui, sans-serif';
  const catMetrics = ctx.measureText(catText);
  const pillW = Math.min(cardW - 100, catMetrics.width + 52);
  ctx.save();
  drawRoundedRectPath(ctx, cardX + 54, textStartY - 38, pillW, 54, 27);
  ctx.fillStyle = 'rgba(229, 166, 75, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(229, 166, 75, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#E5A64B';
  ctx.fillText(catText, cardX + 80, textStartY - 2);

  // Article Title
  const titleY = textStartY + 84;
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 54px Georgia, Cambria, serif';
  const titleLines = wrapCanvasText(ctx, post.title, cardW - 108, coverImg ? 4 : 6);
  titleLines.forEach((line, i) => {
    ctx.fillText(line, cardX + 54, titleY + i * 72);
  });

  // Read Time / Footer inside Card
  const metaText = post.readTime ? `${post.readTime}  •  Read Full Article` : 'Read Full Article';
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 28px Inter, system-ui, sans-serif';
  ctx.fillText(metaText, cardX + 54, cardY + cardH - 72);

  // Bottom Story Sticker Hint Pill
  ctx.textAlign = 'center';
  ctx.save();
  drawRoundedRectPath(ctx, 180, 1595, 720, 98, 49);
  ctx.fillStyle = '#E5A64B';
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#0E1724';
  ctx.font = 'bold 30px Inter, system-ui, sans-serif';
  ctx.fillText('Tap Link Sticker to Read Article', 540, 1656);

  return canvas;
}

/**
 * Generates an image File suitable for Instagram Story sharing.
 * Avoids throwing on CORS-tainted external images by falling back to a crisp typographic card.
 */
export async function generateInstagramStoryCardFile(
  post: SocialSharePost,
  includeCoverImage = true
): Promise<File | null> {
  if (typeof document === 'undefined') return null;

  const coverImg =
    includeCoverImage && post.coverImage ? await loadImageWithTimeout(post.coverImage, 1500) : null;

  const tryExport = (img: HTMLImageElement | null): Promise<File | null> =>
    new Promise((resolve) => {
      try {
        const canvas = renderStoryCanvas(post, img);
        canvas.toBlob((blob) => {
          if (!blob) {
            resolve(null);
            return;
          }
          resolve(new File([blob], `${post.slug || 'article'}-story.png`, { type: 'image/png' }));
        }, 'image/png');
      } catch {
        resolve(null);
      }
    });

  let file = await tryExport(coverImg);
  // If external cover tainted the canvas, immediately retry clean typographic Story Card
  if (!file && coverImg) {
    file = await tryExport(null);
  }
  return file;
}

function downloadStoryImageFallback(file: File) {
  try {
    const objectUrl = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
  } catch {}
}

/**
 * Shares an article as an Instagram Story visual card (image File + copied URL) rather than a plain-text DM.
 * Passing an optional `pregeneratedFile` preserves iOS Safari user-gesture activation cleanly.
 */
export async function shareToInstagramStory(
  post: SocialSharePost,
  options?: {
    pregeneratedFile?: File | null;
    showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
  }
): Promise<void> {
  const postUrl = getCanonicalArticleUrl(post.slug);
  const showToast = options?.showToast;

  // Use pre-generated Story Card if ready so iOS Safari keeps user gesture activation; otherwise generate synchronously without remote image wait
  const storyFile =
    options?.pregeneratedFile || (await generateInstagramStoryCardFile(post, false));

  if (
    storyFile &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [storyFile] })
  ) {
    // Copy link in background so author can paste it into Instagram's Link Sticker
    void copyTextSafely(postUrl);
    try {
      // IMPORTANT: Share ONLY the image file + title (omitting `url` prevents Instagram from opening DM mode)
      await navigator.share({
        files: [storyFile],
        title: post.title,
      });
      showToast?.('Article link copied — paste it into your Instagram Story Link Sticker!', 'info');
      return;
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }
  }

  // Fallback for desktop or browsers that do not support `navigator.share({ files })`
  await copyTextSafely(postUrl);
  if (storyFile) {
    downloadStoryImageFallback(storyFile);
    showToast?.(
      'Story Card downloaded & link copied! Open Instagram Stories, pick the image, and paste the Link Sticker.',
      'success'
    );
  } else {
    showToast?.('Link copied! Paste it into your Instagram Story Link Sticker.', 'info');
  }

  if (isMobileShareDevice()) {
    window.location.href = 'instagram://story-camera';
  } else {
    window.open('https://www.instagram.com', '_blank', 'noopener,noreferrer');
  }
}
