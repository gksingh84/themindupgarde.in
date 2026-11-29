/**
 * Precise Content & Cover Image Synchronization Script
 * 
 * STRICT RULES:
 * 1. STRICTLY DO NOT change Date (publishedAt), Category (category), Sub-Category (subcategory), or Author (author).
 * 2. Update ONLY main content and coverImage in DynamoDB.
 * 3. Replace any broken proxy coverImages (/api/blogs/.../cover) with real CDN image URLs or static assets.
 * 4. Sync src/data/blogs.json with the user's current Dates, Categories, and Authors so both are in perfect harmony.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

function decodeEntities(str = '') {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&#8217;/g, "'")
    .replace(/&#8220;/g, '"')
    .replace(/&#8221;/g, '"')
    .replace(/&#8211;/g, '-')
    .replace(/&#8212;/g, '--')
    .replace(/&#038;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function normalize(s = '') {
  return decodeEntities(s)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function cleanWpContent(html = '') {
  if (!html) return '';
  return html
    .replace(/<!--\s*\/?wp:[^>]*-->/gi, '')
    .replace(/<p>\s*(?:&nbsp;|\s)*<\/p>/gi, '')
    .replace(/\[caption[^\]]*\]([\s\S]*?)\[\/caption\]/gi, '$1')
    .replace(/\[\/?(gallery|embed|video|audio)[^\]]*\]/gi, '')
    .trim();
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { timeout: 15000 }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(JSON.parse(data));
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${data.slice(0, 200)}`));
          }
        } catch (e) {
          reject(e);
        }
      });
    }).on('error', reject).on('timeout', () => reject(new Error('Timeout')));
  });
}

function httpPut(url, payload) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname,
      port: 443,
      path: u.pathname + u.search,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
      },
      timeout: 20000,
    }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(JSON.parse(body));
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
          }
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Timeout'));
    });
    req.write(data);
    req.end();
  });
}

async function run() {
  console.log('====================================================');
  console.log('🔄 TMU PRECISE CONTENT & COVER SYNCING SYSTEM');
  console.log('====================================================\n');

  // 1. Parse WordPress XML for content & real featured images
  const contentLibrary = new Map();
  const coverLibrary = new Map();

  const xmlPath = path.join(process.cwd(), 'wordpress-export.xml');
  if (fs.existsSync(xmlPath)) {
    console.log('📖 Parsing wordpress-export.xml...');
    const xml = fs.readFileSync(xmlPath, 'utf8');
    const items = xml.split(/<item>/i).slice(1).map(b => b.split(/<\/item>/i)[0]);

    // Attachments
    const attachmentMap = new Map();
    for (const b of items) {
      const type = (b.match(/<wp:post_type>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/wp:post_type>/i) || [])[1];
      if (type === 'attachment') {
        const id = (b.match(/<wp:post_id>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/wp:post_id>/i) || [])[1];
        const url = (b.match(/<wp:attachment_url>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/wp:attachment_url>/i) || [])[1] ||
                    (b.match(/<guid[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/guid>/i) || [])[1];
        if (id && url) attachmentMap.set(id.trim(), url.trim());
      }
    }

    // Posts
    for (const b of items) {
      const type = (b.match(/<wp:post_type>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/wp:post_type>/i) || [])[1];
      if (type !== 'post') continue;

      const title = (b.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i) || [])[1] || '';
      const contentMatch = b.match(/<content:encoded>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/content:encoded>/i);
      const rawContent = contentMatch ? contentMatch[1].trim() : '';

      // Find thumbnail
      const postmeta = b.split(/<wp:postmeta>/i).slice(1);
      let thumbId = '';
      for (const m of postmeta) {
        const k = (m.match(/<wp:meta_key>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/wp:meta_key>/i) || [])[1];
        const v = (m.match(/<wp:meta_value>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/wp:meta_value>/i) || [])[1];
        if (k === '_thumbnail_id' && v) {
          thumbId = v.trim();
          break;
        }
      }

      let cover = '';
      if (thumbId && attachmentMap.has(thumbId)) {
        cover = attachmentMap.get(thumbId);
      }
      if (!cover) {
        const imgM = b.match(/<img[^>]+src=["']([^"']+)["']/i);
        if (imgM) cover = imgM[1];
      }

      const norm = normalize(title);
      if (norm && rawContent) {
        contentLibrary.set(norm, cleanWpContent(rawContent));
      }
      if (norm && cover) {
        coverLibrary.set(norm, cover);
      }
    }
  }

  // 2. Add local blogs.json to content library
  const localBlogsPath = path.join(process.cwd(), 'src/data/blogs.json');
  let localBlogs = [];
  if (fs.existsSync(localBlogsPath)) {
    localBlogs = JSON.parse(fs.readFileSync(localBlogsPath, 'utf8'));
    for (const b of localBlogs) {
      const norm = normalize(b.title);
      if (b.content && b.content.trim() && !contentLibrary.has(norm)) {
        contentLibrary.set(norm, b.content.trim());
      }
      if (b.coverImage && !b.coverImage.startsWith('/api/blogs/') && !coverLibrary.has(norm)) {
        coverLibrary.set(norm, b.coverImage);
      }
    }
  }

  // 3. Known custom covers
  coverLibrary.set(normalize('6 Life Insurance Mistakes That Could Leave Your Family Exposed'), '/images/covers/6-life-insurance-mistakes.webp');
  coverLibrary.set(normalize('Why You Need Critical Illness Cover on Top of Your Mediclaim?'), '/images/covers/critical-illness-cover.webp');
  coverLibrary.set(normalize('Pure Term Life Insurance vs Endowment & ULIPs: The Mathematical Truth'), '/images/insurance.svg');
  coverLibrary.set(normalize('The Ultimate Guide to Health Insurance in India: Room Rent Caps, Restoration, and Fine Print'), '/images/insurance.svg');
  coverLibrary.set(normalize('The Psychology of Supermarket Layouts: How Dark Architecture Costs You Thousands'), '/images/mental-models.svg');
  coverLibrary.set(normalize("Deconstructing RBI's Monetary Policy: How Repo Rate Shifts Affect Your EMI and Inflation"), '/images/banking.svg');
  coverLibrary.set(normalize('The Anatomy of High Leverage: How Second-Order Thinking Changes Decisions'), '/images/mental-models.svg');
  coverLibrary.set(normalize('Understanding Repo Rate'), '/images/banking.svg');
  coverLibrary.set(normalize('Understanding Cash Reserve Ratio (CRR)'), '/images/banking.svg');
  coverLibrary.set(normalize('Checklist to Compare Term Insurance Plans in India'), '/images/insurance.svg');

  console.log(`✅ Loaded ${contentLibrary.size} content articles and ${coverLibrary.size} cover images in library.\n`);

  // 4. Fetch all live blogs
  console.log('🌐 Fetching all blogs from live site https://themindupgrade.in ...');
  const liveList = await httpGet('https://themindupgrade.in/api/blogs?includeDrafts=true');
  console.log(`📊 Found ${liveList.length} blogs in live database.\n`);

  let restoredContentCount = 0;
  let restoredCoverCount = 0;
  let preservedCount = 0;

  for (let i = 0; i < liveList.length; i++) {
    const item = liveList[i];
    const progress = `[${i + 1}/${liveList.length}]`;

    // Fetch single blog to get current live record
    let liveBlog = null;
    try {
      liveBlog = await httpGet(`https://themindupgrade.in/api/blogs/${encodeURIComponent(item.id)}`);
    } catch {
      try {
        liveBlog = await httpGet(`https://themindupgrade.in/api/blogs/${encodeURIComponent(item.slug)}`);
      } catch {}
    }

    if (!liveBlog) {
      console.warn(`${progress} Could not fetch live blog ${item.id}`);
      continue;
    }

    const norm = normalize(liveBlog.title);
    let matchedContent = contentLibrary.get(norm);
    let matchedCover = coverLibrary.get(norm);

    if (!matchedContent) {
      for (const [k, v] of contentLibrary.entries()) {
        if (norm.includes(k) || k.includes(norm)) {
          matchedContent = v;
          break;
        }
      }
    }

    if (!matchedCover) {
      for (const [k, v] of coverLibrary.entries()) {
        if (norm.includes(k) || k.includes(norm)) {
          matchedCover = v;
          break;
        }
      }
    }

    // Determine what needs updating
    const currentContent = (liveBlog.content || '').trim();
    const currentCover = (liveBlog.coverImage || '').trim();

    const needsContent = currentContent.length === 0 && matchedContent;
    const needsCover = (!currentCover || currentCover.startsWith('/api/blogs/')) && matchedCover;

    const updates = {};
    if (needsContent) {
      updates.content = matchedContent;
    }
    if (needsCover) {
      updates.coverImage = matchedCover;
    }

    if (Object.keys(updates).length > 0) {
      console.log(`${progress} 🔄 UPDATING [ID: ${liveBlog.id}] "${liveBlog.title}"`);
      console.log(`   🔒 PRESERVING Date: "${liveBlog.publishedAt}" | Category: "${liveBlog.category}" | Subcategory: "${liveBlog.subcategory}" | Author: "${liveBlog.author?.name}"`);
      if (needsContent) console.log(`   📝 RETRIEVING Content (${matchedContent.length} chars)`);
      if (needsCover) console.log(`   🖼️  RETRIEVING Cover: "${matchedCover}"`);

      try {
        // Send PUT with ONLY the fields to update
        await httpPut(`https://themindupgrade.in/api/blogs/${encodeURIComponent(liveBlog.id)}`, updates);
        if (needsContent) restoredContentCount++;
        if (needsCover) restoredCoverCount++;

        // Update local blogs.json to synchronize with user's latest metadata + restored content/cover
        const localIdx = localBlogs.findIndex(b => b.id === liveBlog.id || b.slug === liveBlog.slug);
        const updatedLocal = {
          ...(localIdx > -1 ? localBlogs[localIdx] : liveBlog),
          // User's metadata preserved
          publishedAt: liveBlog.publishedAt,
          category: liveBlog.category,
          subcategory: liveBlog.subcategory,
          author: liveBlog.author,
          title: liveBlog.title,
          slug: liveBlog.slug,
          // Retrieved content and cover
          content: updates.content || liveBlog.content || (localIdx > -1 ? localBlogs[localIdx].content : ''),
          coverImage: updates.coverImage || liveBlog.coverImage || (localIdx > -1 ? localBlogs[localIdx].coverImage : ''),
        };

        if (localIdx > -1) {
          localBlogs[localIdx] = updatedLocal;
        } else {
          localBlogs.push(updatedLocal);
        }

        console.log(`   ✅ Successfully updated ID ${liveBlog.id}\n`);
      } catch (err) {
        console.error(`   ❌ Failed to update ID ${liveBlog.id}:`, err.message);
      }

      await new Promise(r => setTimeout(r, 200));
    } else {
      console.log(`${progress} ⏩ OK (Content & Cover valid): "${liveBlog.title}"`);
      preservedCount++;

      // Also ensure localBlogs reflects any manual user metadata edits
      const localIdx = localBlogs.findIndex(b => b.id === liveBlog.id || b.slug === liveBlog.slug);
      if (localIdx > -1) {
        localBlogs[localIdx].publishedAt = liveBlog.publishedAt;
        localBlogs[localIdx].category = liveBlog.category;
        localBlogs[localIdx].subcategory = liveBlog.subcategory;
        localBlogs[localIdx].author = liveBlog.author;
      }
    }
  }

  // Save updated local blogs.json
  try {
    fs.writeFileSync(localBlogsPath, JSON.stringify(localBlogs, null, 2), 'utf8');
    console.log('💾 Synchronized src/data/blogs.json with all latest user metadata and restored content/covers.');
  } catch (e) {
    console.error('Failed to write local blogs.json:', e.message);
  }

  console.log('\n====================================================');
  console.log('🎉 SYNC SUMMARY:');
  console.log(`   Total Blogs Audited:        ${liveList.length}`);
  console.log(`   Content Restored:           ${restoredContentCount}`);
  console.log(`   Cover Images Restored:      ${restoredCoverCount}`);
  console.log(`   Already Valid (Preserved):  ${preservedCount}`);
  console.log('====================================================\n');
}

run().catch(err => {
  console.error('Fatal sync error:', err);
  process.exit(1);
});
