/**
 * Script: sync-local-blogs-with-live.js
 * 
 * Synchronizes local src/data/blogs.json to match 100% of live DynamoDB:
 * 1. Permanently removes the 6 deleted default blogs (IDs: 2, 3, 4, 5, 7, 50).
 * 2. Incorporates any newly added live blogs (e.g. ID 1795957137309 "RBI New Fraud Rules 2027").
 * 3. Saves cover images cleanly to public/images/covers/ where applicable.
 * 4. Ensures exactly 131 live articles in src/data/blogs.json.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const DELETED_DEFAULT_IDS = ['2', '3', '4', '5', '7', '50'];
const DELETED_DEFAULT_SLUGS = [
  'ultimate-guide-health-insurance-india',
  'anatomy-high-leverage-second-order-thinking',
  'rbi-monetary-policy-repo-rate-inflation-guide',
  'psychology-supermarket-layouts-dark-patterns',
  'pure-term-life-insurance-vs-endowment-ulip',
  'budget-2025-26-explained-simply-more-money-in-your-pocket'
];

function httpGet(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { timeout: 20000 }, (res) => {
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

async function run() {
  console.log('Fetching live blogs list...');
  const liveList = await httpGet('https://themindupgrade.in/api/blogs?includeDrafts=true');
  console.log(`Live blogs count: ${liveList.length}`);

  const localBlogsPath = path.join(process.cwd(), 'src/data/blogs.json');
  const localBlogs = JSON.parse(fs.readFileSync(localBlogsPath, 'utf8'));
  const localMap = new Map(localBlogs.map(b => [String(b.id), b]));

  // Remove the 6 deleted default blogs from localMap
  DELETED_DEFAULT_IDS.forEach(id => localMap.delete(id));
  DELETED_DEFAULT_SLUGS.forEach(slug => {
    for (const [k, b] of localMap.entries()) {
      if (b.slug === slug) localMap.delete(k);
    }
  });

  const finalBlogs = [];

  for (let i = 0; i < liveList.length; i++) {
    const item = liveList[i];
    const idStr = String(item.id);
    const progress = `[${i + 1}/${liveList.length}]`;

    if (DELETED_DEFAULT_IDS.includes(idStr) || DELETED_DEFAULT_SLUGS.includes(item.slug)) {
      console.log(`${progress} Skipping deleted blog ID ${idStr}`);
      continue;
    }

    let fullBlog = localMap.get(idStr);
    if (!fullBlog || !fullBlog.content) {
      console.log(`${progress} Fetching full details for ID ${idStr}: "${item.title}"`);
      try {
        const remote = await httpGet(`https://themindupgrade.in/api/blogs/${encodeURIComponent(item.id)}`);
        if (remote && remote.content) {
          fullBlog = remote;
        } else {
          fullBlog = { ...item, ...(fullBlog || {}) };
        }
      } catch (err) {
        console.warn(`Could not fetch ID ${idStr}:`, err.message);
        fullBlog = { ...item, ...(fullBlog || {}) };
      }
    } else {
      // Sync metadata from live
      fullBlog.views = item.views !== undefined ? item.views : fullBlog.views;
      fullBlog.likes = item.likes !== undefined ? item.likes : fullBlog.likes;
      fullBlog.featured = item.featured !== undefined ? item.featured : fullBlog.featured;
      fullBlog.status = item.status || fullBlog.status;
      if (item.publishedAt) fullBlog.publishedAt = item.publishedAt;
      if (item.category) fullBlog.category = item.category;
      if (item.subcategory) fullBlog.subcategory = item.subcategory;
      if (item.author) fullBlog.author = item.author;
    }

    // If coverImage is base64, save to public/images/covers/
    if (fullBlog.coverImage && fullBlog.coverImage.startsWith('data:image')) {
      const match = fullBlog.coverImage.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
      if (match) {
        const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
        const fileName = `${fullBlog.slug || fullBlog.id}.${ext}`;
        const filePath = path.join(process.cwd(), 'public/images/covers', fileName);
        try {
          fs.writeFileSync(filePath, Buffer.from(match[2], 'base64'));
          fullBlog.coverImage = `/images/covers/${fileName}`;
          console.log(`Saved cover image: ${fullBlog.coverImage}`);
        } catch (e) {
          console.warn('Failed to save cover image to disk:', e.message);
        }
      }
    }

    finalBlogs.push(fullBlog);
  }

  // Sort by publishedAt newest first
  finalBlogs.sort((a, b) => {
    const timeB = new Date(b.publishedAt || 0).getTime();
    const timeA = new Date(a.publishedAt || 0).getTime();
    return timeB - timeA;
  });

  console.log(`Final synced blogs count: ${finalBlogs.length}`);
  fs.writeFileSync(localBlogsPath, JSON.stringify(finalBlogs, null, 2), 'utf8');
  console.log('Successfully wrote synchronized src/data/blogs.json!');
}

run().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
