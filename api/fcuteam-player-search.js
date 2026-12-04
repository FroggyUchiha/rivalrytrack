module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=300');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const query = String(req.query?.q || '').trim().slice(0, 80);
  if (query.length < 2) return res.status(200).json({ results: [], source: 'FCUTeam' });

  const decode = value => String(value || '').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const absolute = value => {
    const raw = decode(value).replace(/\\\//g, '/').trim();
    if (!raw || raw.startsWith('data:')) return '';
    if (raw.startsWith('//')) return 'https:' + raw;
    if (raw.startsWith('/')) return 'https://fcuteam.com' + raw;
    return raw;
  };
  const strip = html => decode(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  const cardLinks = html => {
    const found = new Map();
    const re = /<a\b[^>]*href=["']([^"']*\/(?:en|public\/en)\/player\/(\d+)\/([^"'?#]+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = re.exec(html))) {
      const id = match[2], href = absolute(match[1]);
      const block = match[0] + html.slice(re.lastIndex, re.lastIndex + 900);
      const imgTag = block.match(/<img\b[^>]*>/i)?.[0] || '';
      const attr = name => imgTag.match(new RegExp(name + '=["\\']([^"\\']+)["\\']', 'i'))?.[1] || '';
      const image = absolute(attr('src') || attr('data-src') || attr('srcset').split(',')[0]?.trim().split(/\s+/)[0]);
      const text = strip(match[4] + ' ' + block.slice(0, 650));
      const rating = Number((text.match(/\b(4[0-9]|[5-9][0-9])\b/) || [])[1] || 0);
      const slug = decode(match[3]).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
      const name = decode(attr('alt')).replace(/\s+\d{2,3}\s+.*/, '').trim() || slug;
      const position = (text.match(/\b(ST|LW|RW|CAM|CM|CDM|LM|RM|CB|LB|RB|GK)\b/) || [])[1] || '';
      const rarities = ['Rare','Common','Base Icon','Base Hero','Team of the Week','TOTW','Thunderstruck','Star Performer','Ultimate Scream','Flashback','POTM','Road to the Knockouts','RTTK','Ones to Watch','Future Stars','FC Heritage','Hall of FUT: Unleashed','Showdown','Winter Wildcards','Centurions','Fantasy'];
      const rarity = rarities.find(value => new RegExp(value.replace(/[.*+?^${}()|[\\]\\]/g, '\\\\const text = strip(match[4] + ' ' + block.slice(0, 650));
      const rating = Number((text.match(/\b(4[0-9]|[5-9][0-9])\b/) || [])[1] || 0);
      const slug = decode(match[3]).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
      const name = decode(attr('alt')).replace(/\s+\d{2,3}\s+.*/, '').trim() || slug;
      if (!found.has(id)) found.set(id, { id, name, overall: rating || '', position: '', rarity: '', team: '', nation: '', image, cardImage: image, url: href });'), 'i').test(text)) || '';
      if (!found.has(id)) found.set(id, { id, name, overall: rating || '', position, rarity, team: '', nation: '', image, cardImage: image, url: href });
    }
    return [...found.values()];
  };
  const fetchHtml = async url => {
    const response = await fetch(url, {
      headers: { 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36', 'Referer': 'https://fcuteam.com/en/players' },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error('FCUTeam returned HTTP ' + response.status);
    return response.text();
  };
  try {
    const encoded = encodeURIComponent(query);
    const searchUrls = [
      'https://fcuteam.com/en/players?q=' + encoded,
      'https://fcuteam.com/en/players?search=' + encoded,
      'https://fcuteam.com/en/players?name=' + encoded,
      'https://fcuteam.com/public/en/players?q=' + encoded
    ];
    let html = '', lastError = '';
    for (const url of searchUrls) {
      try {
        const candidate = await fetchHtml(url);
        const found = cardLinks(candidate);
        if (found.length) { html = candidate; break; }
      } catch (error) { lastError = error.message || String(error); }
    }
    if (!html) return res.status(502).json({ results: [], source: 'FCUTeam', error: lastError || 'FCUTeam search did not return card results.' });

    let cards = cardLinks(html);
    const normalize = value => String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const needle = normalize(query);
    const matches = cards.filter(card => normalize(card.name).includes(needle) || needle.includes(normalize(card.name)));
    cards = matches;

    if (!cards.length) return res.status(200).json({ results: [], source: 'FCUTeam', game: 'FC 27', error: 'No matching FC 27 player cards were returned by FCUTeam search.' });

    if (cards.length) {
      const detailHtml = await fetchHtml(cards[0].url);
      const versions = cardLinks(detailHtml);
      const byId = new Map([...cards, ...versions].map(card => [card.id, card]));
      cards = [...byId.values()];
      const ogImage = detailHtml.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] || '';
      for (const card of cards) {
        if (!card.cardImage && ogImage) card.cardImage = absolute(ogImage);
        if (!card.image && card.cardImage) card.image = card.cardImage;
      }
    }
    cards = cards.map(card => ({ ...card, cardImage: card.cardImage || card.image || '', image: card.image || card.cardImage || '' }));
    const allCards = String(req.query?.allCards || '') === '1';
    if (!allCards) cards = cards.filter(card => /^(rare|common|gold rare|gold common)$/i.test(String(card.rarity || '')));
    cards.sort((a, b) => Number(b.overall || 0) - Number(a.overall || 0));
    return res.status(200).json({ results: cards.slice(0, allCards ? 100 : 18), source: 'FCUTeam', game: 'FC 27', filter: allCards ? 'all FC 27 card versions' : 'FC 27 Gold base cards only' });
  } catch (error) {
    console.error('FCUTeam player search failed:', error);
    return res.status(502).json({ results: [], source: 'FCUTeam', error: error.message || 'Could not reach FCUTeam.' });
  }
};