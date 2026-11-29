const blogs = require('../src/data/blogs.json');

const headingCounts = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
const samples = { h1: [], h3: [], h4: [] };

blogs.forEach(b => {
  const c = b.content || '';
  ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].forEach(tag => {
    const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
    let m;
    while ((m = regex.exec(c)) !== null) {
      headingCounts[tag]++;
      if (samples[tag] && samples[tag].length < 3) {
        samples[tag].push({ id: b.id, title: b.title, heading: m[0] });
      }
    }
  });
});

console.log('Heading counts across all blogs:', headingCounts);
console.log('H1 samples:', samples.h1);
console.log('H3 samples:', samples.h3);
