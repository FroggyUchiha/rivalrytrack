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

  const extractCardImage = html => {
    if (!html) return '';
    const source = String(html)
      .replace(/\\u002[fF]/g, '/')
      .replace(/\\\//g, '/')
      .replace(/&amp;/g, '&')
      .replace(/%2f/gi, '/')
      .replace(/\\u0026/g, '&');
    const marker = 'futgg-player-item-card/';
    const markerAt = source.indexOf(marker);
    if (markerAt < 0) return '';
    const candidates = [
      source.lastIndexOf('https://game-assets.fut.gg/', markerAt),
      source.lastIndexOf('http://game-assets.fut.gg/', markerAt),
      source.lastIndexOf('//game-assets.fut.gg/', markerAt),
      source.lastIndexOf('/cdn-cgi/image/', markerAt)
    ].filter(index => index >= 0);
    if (!candidates.length) return '';
    const urlStart = Math.max(...candidates);
    let urlEnd = markerAt + marker.length;
    while (urlEnd < source.length && ![' ', '\n', '\r', '\t', '"', "'", '<', '>', '\\'].includes(source[urlEnd])) urlEnd++;
    const candidate = imageUrl(source.slice(urlStart, urlEnd));
    return candidate.startsWith('https://') || candidate.startsWith('http://') ? candidate : '';
  };

  try {
    const encodedQuery = encodeURIComponent(query);
    const searchUrls = [
      'https://www.fut.gg/api/fut/players/v2/search/?name=' + encodedQuery,
      'https://fut.gg/api/fut/players/v2/search/?name=' + encodedQuery,
      'https://www.fut.gg/api/fut/players/v2/search?name=' + encodedQuery
    ];
    let response = null;
    let lastStatus = 0;
    for (const searchUrl of searchUrls) {
      try {
        const attempt = await fetch(searchUrl, {
          headers: {
            'Accept': 'application/json, text/plain, */*',
            'Accept-Language': 'en-US,en;q=0.9',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            'Origin': 'https://www.fut.gg',
            'Referer': 'https://www.fut.gg/',
            'Sec-Fetch-Dest': 'empty',
            'Sec-Fetch-Mode': 'cors',
            'Sec-Fetch-Site': 'same-origin'
          },
          signal: AbortSignal.timeout(12000)
        });
        lastStatus = attempt.status;
        if (attempt.ok) {
          response = attempt;
          break;
        }
        if (attempt.status !== 404 && attempt.status !== 405) {
          console.warn('FUT.GG search endpoint returned HTTP', attempt.status, searchUrl);
        }
      } catch (attemptError) {
        console.warn('FUT.GG search endpoint attempt failed:', searchUrl, attemptError?.message || attemptError);
      }
    }
    if (!response) {
      const detail = lastStatus ? 'FUT.GG returned HTTP ' + lastStatus + '. The source is currently rejecting this server request.' : 'FUT.GG could not be reached from the app server.';
      return res.status(502).json({ results: [], error: detail, upstreamStatus: lastStatus || null });
    }

    const payload = await response.json();
    const source = Array.isArray(payload) ? payload
      : Array.isArray(payload.data) ? payload.data
      : Array.isArray(payload.results) ? payload.results
      : Array.isArray(payload.data?.results) ? payload.data.results
      : Array.isArray(payload.data?.players) ? payload.data.players
      : Array.isArray(payload.data?.items) ? payload.data.items
      : [];

    // The FUT.GG v2 search endpoint is the active FC 27 catalogue. If a row
    // includes an explicit game/year marker, enforce FC 27 rather than allowing
    // an older FC 25/26 item to leak into the profile or upgrade inventory.
    const isFC27Card = p => {
      const marker = pick(p.game, p.gameVersion, p.game_version, p.futYear, p.fut_year, p.year, p.editionYear);
      if (!marker) return true;
      const value = String(marker).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (/fc?25|fc?26|2025|202526/.test(value) || /^(25|26)$/.test(value)) return false;
      return true;
    };
    const results = source.filter(isFC27Card).map((p, index) => {
      const id = pick(p.id, p.playerId, p.eaId, p.eaid, p.itemId, p.definitionId, index);
      const image = imageUrl(p.playerImageUrl || p.playerImage || p.headshotUrl || p.headshot ||
        p.imageUrl || p.image || p.imagePath || p.itemImageUrl || p.picture || p.artwork);
      const cardImage = imageUrl(p.playerItemCardImageUrl || p.playerItemCardImage || p.itemCardImageUrl ||
        p.cardImageUrl || p.cardImage || p.itemImage || p.futggCardImage ||
        p.playerItemCard?.imageUrl || p.playerItemCard?.image || p.itemCard?.imageUrl ||
        p.itemCard?.image || p.card?.imageUrl || p.card?.image || p.images?.playerItemCard);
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
      if (String(req.query?.nextUpgrade || '') === '1' || String(req.query?.allCards || '') === '1') return valid;
      return valid && quality === 'gold' && (rarity === 'rare' || rarity === 'common');
    }).sort((a,b)=>Number(a.overall||0)-Number(b.overall||0));
    if (String(req.query?.nextUpgrade || '') === '1') {
      const after = Number(req.query?.afterOverall || 0);
      const excluded = new Set(String(req.query?.exclude || '').split(',').filter(Boolean));
      const baseCard = p => /^(gold|rare|common|gold rare|gold common)$/i.test(String(p.rarity || '').trim()) ||
        (/^(gold|rare|common)$/i.test(String(p.quality || '').trim()) && !/inform|team of the week|totw|special|promo|hero|icon|champions|moments|flashback|ultimate scream|winter wildcard|future stars|fantasy|centurions|thunderstruck|trophy titans|evolution/i.test(String(p.rarity || '')));
      const special = results.filter(p => Number(p.overall || 0) > after && !excluded.has(String(p.id)) && !baseCard(p) &&
        String(p.rarity || '').trim() !== '');
      const next = special[0] || null;
      res.setHeader('Cache-Control','s-maxage=300, stale-while-revalidate=900');
      return res.status(200).json({results: next ? [next] : [], source:'FUT.GG', mode:'next-upgrade'});
    }
    if (String(req.query?.allCards || '') !== '1') results.splice(18);

    // Import every FUT.GG version once, including its real card artwork. The allCards
    // request is the inventory source, so it must not skip the detail-page image lookup.
    const imageQueue = results.filter(player => !player.cardImage && player.url);
    let imageIndex = 0;
    const hydrateWorker = async () => {
      while (imageIndex < imageQueue.length) {
        const player = imageQueue[imageIndex++];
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
      }
    };
    await Promise.all(Array.from({length: Math.min(6, imageQueue.length)}, () => hydrateWorker()));

    return res.status(200).json({ results, source: 'FUT.GG', game: 'FC 27', filter: String(req.query?.allCards || '') === '1' ? 'FC 27 card versions' : 'FC 27 Gold base cards only' });
  } catch (error) {
    console.error('FUT.GG player search failed:', error);
    return res.status(502).json({ error: 'Could not reach FUT.GG right now. Please try again.' });
  }
};
