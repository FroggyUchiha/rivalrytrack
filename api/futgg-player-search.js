module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=300');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const query = String(req.query?.q || '').trim().slice(0, 80);
  const requestedPlayerId = String(req.query?.playerId || '').trim().slice(0, 24);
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

  const isExplicitlyNotFc27 = player => {
    const urls = [player.url, player.playerUrl, player.href, player.cardUrl, player.itemUrl]
      .filter(Boolean).map(value => String(value).toLowerCase());
    // Older FUT.GG archive routes explicitly start with their game number.
    if (urls.some(value => value.split('/').some(segment => /^(?:23|24|25|26)-\d+(?:[?#].*)?$/.test(segment)))) return true;

    const editionValues = [
      player.game, player.gameName, player.gameVersion, player.edition,
      player.futVersion, player.version, player.season, player.gameYear
    ].filter(value => value !== undefined && value !== null).map(value => String(value).toLowerCase().trim());
    return editionValues.some(value =>
      /^(?:(?:ea sports )?fc\s*)?(?:23|24|25|26)$/.test(value) ||
      /^(?:fc|fut)[\s_-]*(?:23|24|25|26)(?:[\s_-]|$)/.test(value)
    );
  };

  const isBaseGoldCard = player => {
    const quality = String(pick(player.quality, player.qualityName, player.cardQuality, '')).trim().toLowerCase();
    const rarity = String(pick(player.rarityName, player.rarity, player.cardTypeName, player.versionName, player.cardType, '')).trim().toLowerCase();
    const explicitGold = player.isGold === true || player.gold === true ||
      /^(?:gold|gold rare|gold common)$/.test(quality) ||
      /^(?:gold rare|gold common)$/.test(rarity);
    const hasCardClassification = Boolean(quality || rarity || player.isGold !== undefined || player.gold !== undefined);
    if (!hasCardClassification) return true; // Search endpoint returns current-game base player records without card metadata.
    if (!explicitGold && quality !== 'gold') return false;
    // FUT.GG labels special FC 27 items as GOLD quality too. Only the
    // actual Rare/Common base rarities qualify for the Gold base-card view.
    if (!rarity) return quality === 'gold' || explicitGold;
    return /^(?:rare|common|gold rare|gold common|gold)$/.test(rarity);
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
    const url = 'https://www.fut.gg/api/fut/players/v2/search/?name=' + encodeURIComponent(query) + '&game=27';
    const response = await fetch(url, {
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
        'Referer': 'https://www.fut.gg/'
      },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) {
      const upstreamStatus = Number(response.status || 0);
      const diagnostic = {
        provider: 'FUT.GG',
        upstreamStatus,
        upstreamStatusText: String(response.statusText || ''),
        upstreamServer: String(response.headers.get('server') || ''),
        upstreamContentType: String(response.headers.get('content-type') || ''),
        upstreamRequestId: String(response.headers.get('cf-ray') || response.headers.get('x-request-id') || ''),
        retryAfter: String(response.headers.get('retry-after') || '')
      };
      console.warn('[FUT.GG] upstream request rejected', JSON.stringify(diagnostic));
      res.setHeader('Cache-Control', 'no-store');
      if (upstreamStatus === 404) return res.status(200).json({ results: [], source: 'FUT.GG', diagnostic });
      const code = upstreamStatus === 403 || upstreamStatus === 401
        ? 'FUTGG_ACCESS_BLOCKED'
        : upstreamStatus === 429
          ? 'FUTGG_RATE_LIMITED'
          : 'FUTGG_UPSTREAM_HTTP_ERROR';
      return res.status(502).json({
        results: [],
        source: 'FUT.GG',
        error: upstreamStatus === 403 || upstreamStatus === 401
          ? 'FUT.GG is rejecting requests from the server.'
          : upstreamStatus === 429
            ? 'FUT.GG is rate-limiting requests. Try again shortly.'
            : 'FUT.GG search is temporarily unavailable.',
        code,
        diagnostic
      });
    }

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
        rarity: pick(p.rarityName, p.rarity, p.cardTypeName, p.versionName, p.cardType, 'Ultimate Team'),
        quality: pick(p.quality, p.qualityName, p.cardQuality),
        team: pick(p.clubName, p.teamName, p.club?.name, p.team),
        nation: pick(p.nationName, p.nation?.name, p.nationalityName),
        image,
        cardImage,
        price: pick(p.price),
        isObjective: !!p.isObjective,
        url: pick(p.url, p.playerUrl, p.href),
        playerId: (String(pick(p.url, p.playerUrl, p.href)).match(/\\/players\\/(\\d+)-/i)||[])[1] || '',
        game: pick(p.game, p.gameName, p.gameVersion, p.edition, p.futVersion, p.version, p.season, p.gameYear),
        qualityRaw: pick(p.quality, p.qualityName, p.cardQuality),
        rarityRaw: pick(p.rarityName, p.rarity, p.cardTypeName, p.versionName, p.cardType)
      };
    }).filter(p => {
      const quality = String(p.quality || '').trim().toLowerCase();
      const rarity = String(p.rarity || '').trim().toLowerCase();
      const valid = p.name !== 'Unknown player' || p.id !== '0';
      // This FUT.GG v2 search endpoint is scoped to the site's currently selected game.
      // Reject only records explicitly tagged as an older game; do not require a
      // particular card URL shape because search records often omit card URLs.
      const currentGame = !isExplicitlyNotFc27(p);
      const isBaseGold = isBaseGoldCard(p);
      const matchesSelectedPlayer = !requestedPlayerId || String(p.playerId||'') === requestedPlayerId;
      if (String(req.query?.nextUpgrade || '') === '1' || String(req.query?.allCards || '') === '1') return valid && currentGame && matchesSelectedPlayer;
      return valid && currentGame && matchesSelectedPlayer && isBaseGold;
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
    const diagnostic = {
      provider: 'FUT.GG',
      errorName: String(error?.name || 'Error'),
      errorCode: String(error?.code || ''),
      errorMessage: String(error?.message || 'Unknown upstream error').slice(0, 240)
    };
    console.error('[FUT.GG] player search failed', JSON.stringify(diagnostic));
    res.setHeader('Cache-Control', 'no-store');
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return res.status(502).json({
      error: timedOut
        ? 'FUT.GG did not respond before the request timed out.'
        : 'Could not reach FUT.GG right now. Please try again.',
      code: timedOut ? 'FUTGG_TIMEOUT' : 'FUTGG_NETWORK_ERROR',
      diagnostic
    });
  }
};
