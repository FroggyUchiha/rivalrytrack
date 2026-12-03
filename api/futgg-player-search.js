module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=300');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const query = String(req.query?.q || '').trim().slice(0, 80);
  if (query.length < 2) return res.status(200).json({ results: [] });

  const pick = (...values) => values.find(v => v !== undefined && v !== null && String(v).trim() !== '') ?? '';
  const imageUrl = value => {
    if (!value) return '';
    if (typeof value === 'object') value = value.url || value.src || value.imageUrl || value.path || '';
    const raw = String(value).trim();
    if (!raw) return '';
    if (raw.startsWith('//')) return 'https:' + raw;
    if (raw.startsWith('/')) return 'https://www.fut.gg' + raw;
    return raw;
  };

  try {
    const url = 'https://www.fut.gg/api/fut/players/v2/search/?name=' + encodeURIComponent(query);
    const response = await fetch(url, {
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
        'Referer': 'https://www.fut.gg/'
      },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) return res.status(response.status === 404 ? 200 : 502).json({ results: [], error: 'FUT.GG search is temporarily unavailable.' });

    const payload = await response.json();
    const source = Array.isArray(payload) ? payload : (payload.data || payload.results || []);
    const results = source.map((p, index) => {
      const id = pick(p.id, p.playerId, p.eaId, p.eaid, p.itemId, p.definitionId, index);
      const image = imageUrl(p.playerImageUrl || p.playerImage || p.headshotUrl || p.headshot ||
        p.imageUrl || p.image || p.imagePath || p.itemImageUrl || p.picture || p.artwork);
      return {
        id: String(id),
        name: pick(p.commonName, p.name, p.playerName, 'Unknown player'),
        overall: pick(p.overall, p.rating, p.ovr),
        position: pick(p.position, p.positionName, p.playerPosition, Array.isArray(p.positions) ? p.positions[0] : ''),
        rarity: pick(p.rarityName, p.rarity, p.cardTypeName, p.versionName, 'Ultimate Team'),
        quality: pick(p.quality),
        team: pick(p.clubName, p.teamName, p.club?.name, p.team),
        nation: pick(p.nationName, p.nation?.name, p.nationalityName),
        image,
        price: pick(p.price),
        isObjective: !!p.isObjective,
        url: pick(p.url, p.playerUrl, p.href)
      };
    }).filter(p => {
      const quality = String(p.quality || '').trim().toLowerCase();
      const rarity = String(p.rarity || '').trim().toLowerCase();
      return (p.name !== 'Unknown player' || p.id !== '0') &&
        quality === 'gold' && (rarity === 'rare' || rarity === 'common');
    }).slice(0, 30);

    return res.status(200).json({ results, source: 'FUT.GG', filter: 'Gold base cards only' });
  } catch (error) {
    console.error('FUT.GG player search failed:', error);
    return res.status(502).json({ error: 'Could not reach FUT.GG right now. Please try again.' });
  }
};
