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

  const isFc27Card = player => {
    const urls = [player.url, player.playerUrl, player.href, player.cardUrl, player.itemUrl]
      .filter(Boolean).map(value => String(value).toLowerCase());
    // FUT.GG card routes encode the game edition as /27-<card-id>/.
    if (urls.some(value => /(?:^|\\/)27-\\d+(?:\\/|$|[?#])/.test(value))) return true;

    // Accept explicit edition metadata only when it unambiguously identifies FC 27.
    const editionValues = [
      player.game, player.gameName, player.gameVersion, player.edition,
      player.futVersion, player.version, player.season
    ].filter(value => value !== undefined && value !== null).map(value => String(value).toLowerCase().trim());
    return editionValues.some(value =>
      /^(?:ea sports fc\\s*)?27$/.test(value) ||
      /^(?:fc|fut)[\\s_-]*27(?:[\\s_-]|$)/.test(value)
    );
  };

  const extractCardImage = html => {
    if (!html) return '';
    const source = String(html)
      .split('\\u002F').join('/')
      .split('\\/').join('/')
      .replace(/&amp;/g, '&');
    const marker = 'futgg-player-item-card/';
    const markerAt = source.indexOf(marker);
    if (markerAt < 0) return '';
    let urlStart = source.lastIndexOf('https://game-assets.fut.gg/', markerAt);
    if (urlStart < 0) urlStart = source.lastIndexOf('/cdn-cgi/image/', markerAt);
    if (urlStart < 0) return '';
    let urlEnd = markerAt + marker.length;
    while (urlEnd < source.length && !/[\s"'<>\\]/.test(source[urlEnd])) urlEnd++;
    return imageUrl(source.slice(urlStart, urlEnd));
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
      const cardImage = imageUrl(p.playerItemCardImageUrl || p.playerItemCardImage || p.itemCardImageUrl ||
        p.cardImageUrl || p.cardImage || p.itemImage || p.futggCardImage || p.card?.image);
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
        cardImage,
        price: pick(p.price),
        isObjective: !!p.isObjective,
        url: pick(p.url, p.playerUrl, p.href)
      };
    }).filter(p => {
      const quality = String(p.quality || '').trim().toLowerCase();
      const rarity = String(p.rarity || '').trim().toLowerCase();
      const valid = p.name !== 'Unknown player' || p.id !== '0';
      // Fail closed: only cards positively identified as FC 27 by their card URL
      // or explicit edition metadata are allowed into the app.
      const isFc27 = isFc27Card(p);
      const isBaseGold = (quality === 'gold' && (rarity === 'rare' || rarity === 'common')) ||
        rarity === 'gold rare' || rarity === 'gold common';
      if (String(req.query?.nextUpgrade || '') === '1' || String(req.query?.allCards || '') === '1') return valid && isFc27;
      return valid && isFc27 && isBaseGold;
    }).sort((a,b)=>Number(a.overall||0)-Number(b.overall||0));
    if (String(req.query?.nextUpgrade || '') === '1') {
      const after = Number(req.query?.afterOverall || 0);
      const excluded = new Set(String(req.query?.exclude || '').split(',').filter(Boolean));
      const upgrades = results.filter(p => {
        const quality = String(p.quality || '').trim().toLowerCase();
        const rarity = String(p.rarity || '').trim().toLowerCase();
        const isBaseGold = (quality === 'gold' && (rarity === 'rare' || rarity === 'common')) ||
          rarity === 'gold rare' || rarity === 'gold common';
        return Number(p.overall || 0) > after && !excluded.has(String(p.id)) && !isBaseGold;
      });
      const next = upgrades[0] || null;
      res.setHeader('Cache-Control','s-maxage=300, stale-while-revalidate=900');
      return res.status(200).json({results: next ? [next] : [], source:'FUT.GG', game:'FC 27', mode:'next-upgrade'});
    }
    if (String(req.query?.allCards || '') !== '1') results.splice(18);

    // The upgrade shop should render the available cards immediately. Avoid waiting for dozens of individual FUT.GG pages; use artwork already present in the search response and the player portrait fallback.
    if (String(req.query?.allCards || '') !== '1') await Promise.all(results.map(async player => {
      if (player.cardImage || !player.url) return;
      try {
        const pageUrl = player.url.startsWith('http') ? player.url : 'https://www.fut.gg' + (player.url.startsWith('/') ? '' : '/') + player.url;
        const pageResponse = await fetch(pageUrl, {
          headers: {
            'Accept': 'text/html,application/xhtml+xml',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
            'Referer': 'https://www.fut.gg/'
          },
          signal: AbortSignal.timeout(9000)
        });
        if (pageResponse.ok) player.cardImage = extractCardImage(await pageResponse.text());
      } catch (error) {
        console.warn('FUT.GG card image lookup failed for', player.id, error?.message || error);
      }
    }));

    return res.status(200).json({ results, source: 'FUT.GG', game: 'FC 27', filter: String(req.query?.allCards || '') === '1' ? 'All FC 27 card versions' : 'FC 27 Gold base cards only' });
  } catch (error) {
    console.error('FUT.GG player search failed:', error);
    return res.status(502).json({ error: 'Could not reach FUT.GG right now. Please try again.' });
  }
};
