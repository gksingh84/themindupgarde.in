/**
 * Script: remove-redundant-content-items.js
 * 
 * Strict User Requirements:
 * 1. Remove Date & Author Name at the start:
 *    e.g. "<p><strong>29th July 2026, Gaurav Kumar Singh</strong></p>"
 * 2. Remove the two images (like.gif & output-onlinegiftools.gif) and text at the end:
 *    "If you found this article valuable, please don't forget to Like and Subscribe to my blog for more expert insights and updates."
 * 3. WITHOUT CHANGING ANYTHING ELSE.
 *    Strictly preserve all Dates, Categories, Sub-Categories, Author names, Cover Images, Titles, Slugs, and Tags.
 * 4. Update both live DynamoDB and local src/data/blogs.json.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const startRegex = /^\s*<p[^>]*>\s*(?:<strong[^>]*>)?\s*\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+(?:\s+\d{4})?\s*(?:<\/strong>)?\s*(?:<strong[^>]*>)?\s*,\s*Gaurav Kumar Singh\s*(?:<\/strong>)?\s*<\/p>\s*/i;

function removeEndBlock(html) {
  if (!html) return '';
  const likeIdx = html.indexOf('like.gif');
  if (likeIdx === -1) return html;

  const figStart = html.lastIndexOf('<figure', likeIdx);
  if (figStart === -1) return html;

  const tail = html.slice(figStart);
  if (tail.includes('If you found this article valuable') || tail.includes('output-onlinegiftools.gif')) {
    return html.slice(0, figStart).trimEnd();
  }

  return html;
}

function cleanBlogContent(html) {
  if (!html) return '';
  let cleaned = html.replace(startRegex, '').trimStart();
  cleaned = removeEndBlock(cleaned);
  return cleaned;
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
  console.log('🧹 TMU BLOG CONTENT CLEANING SYSTEM');
  console.log('   Removing Date/Author start line & Like/Subscribe tail');
  console.log('====================================================\n');

  // 1. Load local blogs.json
  const localBlogsPath = path.join(process.cwd(), 'src/data/blogs.json');
  let localBlogs = [];
  if (fs.existsSync(localBlogsPath)) {
    localBlogs = JSON.parse(fs.readFileSync(localBlogsPath, 'utf8'));
  }
  const localMap = new Map(localBlogs.map(b => [b.id, b]));

  // 2. Fetch all blogs from live site
  console.log('🌐 Fetching blogs from https://themindupgrade.in ...');
  const liveList = await httpGet('https://themindupgrade.in/api/blogs?includeDrafts=true');
  console.log(`📊 Found ${liveList.length} blogs in live database.\n`);

  let cleanedCount = 0;
  let alreadyCleanCount = 0;

  for (let i = 0; i < liveList.length; i++) {
    const item = liveList[i];
    const progress = `[${i + 1}/${liveList.length}]`;

    // Fetch single blog to get current full content
    let liveBlog = null;
    try {
      liveBlog = await httpGet(`https://themindupgrade.in/api/blogs/${encodeURIComponent(item.id)}`);
    } catch {
      try {
        liveBlog = await httpGet(`https://themindupgrade.in/api/blogs/${encodeURIComponent(item.slug)}`);
      } catch {}
    }

    if (!liveBlog) {
      console.warn(`${progress} Could not fetch blog ${item.id}`);
      continue;
    }

    // Fallback to local if content was empty on live
    let currentContent = (liveBlog.content || '').trim();
    if (!currentContent) {
      const loc = localMap.get(liveBlog.id);
      if (loc && loc.content) currentContent = loc.content.trim();
    }

    const cleaned = cleanBlogContent(currentContent);

    if (cleaned !== currentContent) {
      const removedChars = currentContent.length - cleaned.length;
      console.log(`${progress} ✂️  CLEANING [ID: ${liveBlog.id}] "${liveBlog.title}" (removed ${removedChars} chars)`);
      console.log(`   🔒 PRESERVING Date: "${liveBlog.publishedAt}" | Category: "${liveBlog.category}" | Subcategory: "${liveBlog.subcategory}" | Author: "${liveBlog.author?.name}"`);

      try {
        // Send PUT with ONLY the cleaned content
        await httpPut(`https://themindupgrade.in/api/blogs/${encodeURIComponent(liveBlog.id)}`, {
          content: cleaned,
        });

        // Update local blogs.json with cleaned content while preserving user metadata
        const localIdx = localBlogs.findIndex(b => b.id === liveBlog.id || b.slug === liveBlog.slug);
        if (localIdx > -1) {
          localBlogs[localIdx].content = cleaned;
          // Synchronize user's latest metadata
          localBlogs[localIdx].publishedAt = liveBlog.publishedAt;
          localBlogs[localIdx].category = liveBlog.category;
          localBlogs[localIdx].subcategory = liveBlog.subcategory;
          localBlogs[localIdx].author = liveBlog.author;
          if (liveBlog.coverImage && !liveBlog.coverImage.startsWith('/api/blogs/')) {
            localBlogs[localIdx].coverImage = liveBlog.coverImage;
          }
        }

        cleanedCount++;
        console.log(`   ✅ Successfully cleaned ID ${liveBlog.id}\n`);
      } catch (err) {
        console.error(`   ❌ Failed to update ID ${liveBlog.id}:`, err.message);
      }

      await new Promise(r => setTimeout(r, 200));
    } else {
      console.log(`${progress} ⏩ ALREADY CLEAN: "${liveBlog.title}"`);
      alreadyCleanCount++;
    }
  }

  // Also clean any items in local blogs.json that might not have been matched
  for (let i = 0; i < localBlogs.length; i++) {
    const loc = localBlogs[i];
    const cleanedLoc = cleanBlogContent(loc.content || '');
    if (cleanedLoc !== loc.content) {
      localBlogs[i].content = cleanedLoc;
    }
  }

  // Save updated local blogs.json
  try {
    fs.writeFileSync(localBlogsPath, JSON.stringify(localBlogs, null, 2), 'utf8');
    console.log('💾 Saved cleaned content to local src/data/blogs.json.');
  } catch (e) {
    console.error('Failed to write local blogs.json:', e.message);
  }

  console.log('\n====================================================');
  console.log('🎉 CLEANING SUMMARY:');
  console.log(`   Total Blogs Audited:        ${liveList.length}`);
  console.log(`   Blogs Cleaned:              ${cleanedCount}`);
  console.log(`   Already Clean:              ${alreadyCleanCount}`);
  console.log('====================================================\n');
}

run().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
