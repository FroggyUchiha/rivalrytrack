module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const query = String(req.query?.q || '').trim().slice(0, 80);
  if (query.length < 2) return res.status(200).json({ results: [] });

  const decode = value => String(value || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/&ouml;/g, 'ö').replace(/&uuml;/g, 'ü')
    .replace(/&auml;/g, 'ä').replace(/&szlig;/g, 'ß')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

  const strip = value => decode(String(value || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  const attr = (tag, name) => {
    const match = String(tag || '').match(new RegExp('\\b' + name + '\\s*=\\s*["\\']([^"\\']*)["\\']', 'i'));
    return match ? decode(match[1]) : '';
  };
  const absolute = value => {
    const clean = decode(value).trim();
    if (!clean) return '';
    if (clean.startsWith('//')) return 'https:' + clean;
    if (clean.startsWith('/')) return 'https://www.transfermarkt.com' + clean;
    return clean;
  };

  try {
    const url = 'https://www.transfermarkt.com/schnellsuche/ergebnis/schnellsuche?query=' + encodeURIComponent(query) + '&x=0&y=0';
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://www.transfermarkt.com/'
      },
      signal: AbortSignal.timeout(10000)
    });

    if (!response.ok) {
      return res.status(502).json({ error: 'Transfermarkt is temporarily unavailable. Please try again.' });
    }

    const html = await response.text();
    if (html.length < 3000 || /captcha|access denied|verify you are human|automated requests/i.test(html)) {
      return res.status(503).json({ error: 'Transfermarkt is temporarily blocking search requests. Try again later or open the search on Transfermarkt.' });
    }

    const results = [];
    const seen = new Set();
    const anchorPattern = /<a\b[^>]*href=["']([^"']*\/profil\/spieler\/(\d+)[^"']*)["'][^>]*>[\s\S]*?<\/a>/gi;
    for (const match of html.matchAll(anchorPattern)) {
      const href = match[1];
      const id = match[2];
      if (seen.has(id)) continue;

      const anchorStart = match.index;
      const anchorEnd = anchorStart + match[0].length;
      const rowStart = html.lastIndexOf('<tr', anchorStart);
      const rowEnd = html.indexOf('</tr>', anchorEnd);
      const row = rowStart >= 0 && rowEnd >= 0 ? html.slice(rowStart, rowEnd + 5) : match[0];
      const title = attr(match[0].slice(0, match[0].indexOf('>') + 1), 'title');
      const name = strip(title || match[0].replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, ''));
      if (!name || name.length > 90) continue;

      const clubMatch = row.match(/<a\b[^>]*href=["'][^"']*\/startseite\/verein\/[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
      const positionMatch = row.match(/<td\b[^>]*class=["'][^"']*posrela[^"']*["'][^>]*>([\s\S]*?)<\/td>/i);
      const ageMatch = row.match(/<td\b[^>]*class=["'][^"']*zentriert[^"']*["'][^>]*>\s*(\d{1,2})\s*<\/td>/i);
      const imageTags = row.match(/<img\b[^>]*>/gi) || [];
      let image = '';
      for (const imageTag of imageTags) {
        const candidate = absolute(attr(imageTag, 'data-src') || attr(imageTag, 'src'));
        if (/portrait/i.test(candidate)) { image = candidate; break; }
      }

      seen.add(id);
      results.push({
        id,
        name,
        url: absolute(href),
        image,
        team: clubMatch ? strip(clubMatch[1]) : '',
        position: positionMatch ? strip(positionMatch[1]) : '',
        age: ageMatch ? ageMatch[1] : ''
      });
      if (results.length >= 8) break;
    }

    return res.status(200).json({ results, source: 'Transfermarkt' });
  } catch (error) {
    console.error('Transfermarkt player search failed:', error);
    return res.status(502).json({ error: 'Could not reach Transfermarkt right now. Check your connection and try again.' });
  }
};
