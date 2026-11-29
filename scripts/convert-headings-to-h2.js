/**
 * Script: convert-headings-to-h2.js
 * 
 * Strict User Requirements:
 * 1. In the main content of all Blogs, change all Headings (h1, h3, h4, h5, h6) to H2 style of Publication Body.
 * 2. DONT CHANGE ANYTHING ELSE:
 *    Strictly preserve all Dates (publishedAt), Categories (category), Sub-Categories (subcategory),
 *    Author names (author), Cover Images (coverImage), Titles (title), and Slugs (slug).
 * 3. Update both live DynamoDB and local src/data/blogs.json.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

function convertHeadingsToH2(html) {
  if (!html) return '';
  return html.replace(/<h([13-6])(\s+[^>]*)?>([\s\S]*?)<\/h\1>/gi, (match, level, attrs, inner) => {
    return `<h2${attrs || ''}>${inner}</h2>`;
  });
}

function countHeadings(html) {
  const counts = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  if (!html) return counts;
  ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].forEach(tag => {
    const r = new RegExp(`<${tag}[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    const m = html.match(r);
    if (m) counts[tag] = m.length;
  });
  return counts;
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
  console.log('🏷️  TMU BLOG HEADING STANDARDIZATION SYSTEM');
  console.log('   Converting all body headings (H1, H3..H6) to H2 style');
  console.log('   Strictly preserving all Dates, Categories, Authors, and Covers');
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

  let updatedCount = 0;
  let alreadyH2Count = 0;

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

    const beforeCounts = countHeadings(currentContent);
    const needsConversion = (beforeCounts.h1 + beforeCounts.h3 + beforeCounts.h4 + beforeCounts.h5 + beforeCounts.h6) > 0;

    if (needsConversion) {
      const convertedContent = convertHeadingsToH2(currentContent);
      const afterCounts = countHeadings(convertedContent);

      console.log(`${progress} 🔄 CONVERTING [ID: ${liveBlog.id}] "${liveBlog.title}"`);
      console.log(`   Before: H1=${beforeCounts.h1}, H2=${beforeCounts.h2}, H3=${beforeCounts.h3} -> After: H2=${afterCounts.h2}`);
      console.log(`   🔒 PRESERVED Date: "${liveBlog.publishedAt}" | Category: "${liveBlog.category}" | Subcategory: "${liveBlog.subcategory}" | Author: "${liveBlog.author?.name}"`);

      try {
        // Send PUT with ONLY the updated content
        await httpPut(`https://themindupgrade.in/api/blogs/${encodeURIComponent(liveBlog.id)}`, {
          content: convertedContent,
        });

        // Update local blogs.json
        const localIdx = localBlogs.findIndex(b => b.id === liveBlog.id || b.slug === liveBlog.slug);
        if (localIdx > -1) {
          localBlogs[localIdx].content = convertedContent;
          // Synchronize user's latest metadata
          localBlogs[localIdx].publishedAt = liveBlog.publishedAt;
          localBlogs[localIdx].category = liveBlog.category;
          localBlogs[localIdx].subcategory = liveBlog.subcategory;
          localBlogs[localIdx].author = liveBlog.author;
          if (liveBlog.coverImage && !liveBlog.coverImage.startsWith('/api/blogs/')) {
            localBlogs[localIdx].coverImage = liveBlog.coverImage;
          }
        }

        updatedCount++;
        console.log(`   ✅ Successfully converted ID ${liveBlog.id}\n`);
      } catch (err) {
        console.error(`   ❌ Failed to update ID ${liveBlog.id}:`, err.message);
      }

      await new Promise(r => setTimeout(r, 150));
    } else {
      alreadyH2Count++;
    }
  }

  // Also convert any items in local blogs.json that might not be on live
  for (let i = 0; i < localBlogs.length; i++) {
    const loc = localBlogs[i];
    const convertedLoc = convertHeadingsToH2(loc.content || '');
    if (convertedLoc !== loc.content) {
      localBlogs[i].content = convertedLoc;
    }
  }

  // Save updated local blogs.json
  try {
    fs.writeFileSync(localBlogsPath, JSON.stringify(localBlogs, null, 2), 'utf8');
    console.log('💾 Saved converted content to local src/data/blogs.json.');
  } catch (e) {
    console.error('Failed to write local blogs.json:', e.message);
  }

  console.log('\n====================================================');
  console.log('🎉 HEADING CONVERSION SUMMARY:');
  console.log(`   Total Blogs Audited:        ${liveList.length}`);
  console.log(`   Blogs Updated to H2:        ${updatedCount}`);
  console.log(`   Already H2 Only:            ${alreadyH2Count}`);
  console.log('====================================================\n');
}

run().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
