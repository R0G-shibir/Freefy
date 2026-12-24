import { Directory, File, Paths } from 'expo-file-system';

export const LYRIC_DIRECTORY = new Directory(Paths.document, 'lyrics');
export const PLAY_HISTORY_FILE = new File(Paths.document, 'play_history.json');
export const TRACK_META_FILE = new File(Paths.document, 'track_meta.json');

export async function loadCachedLyrics(track) {
  if (!LYRIC_DIRECTORY.exists) LYRIC_DIRECTORY.create({ idempotent: true });
  const file = new File(LYRIC_DIRECTORY, `${track.id}.json`);
  if (!file.exists) return null;

  try {
    const payload = JSON.parse(await file.text());
    if (!payload?.syncedLyrics && !payload?.plainLyrics) return null;

    const normalized = {
      syncedLyrics: payload.syncedLyrics || null,
      plainLyrics: payload.plainLyrics || null,
      trackName: payload.trackName || track.title,
      artistName: payload.artistName || track.artist,
      albumName: payload.albumName?.trim() || '',
      savedAt: payload.savedAt || null,
    };
    if (!payload.trackName || !payload.artistName || !payload.savedAt) {
      normalized.savedAt = normalized.savedAt || new Date().toISOString();
      await file.write(JSON.stringify(normalized));
    }
    return normalized;
  } catch {
    return null;
  }
}

export async function saveLyricsToCache(track, lyrics) {
  if (!lyrics?.syncedLyrics && !lyrics?.plainLyrics) return null;
  if (!LYRIC_DIRECTORY.exists) LYRIC_DIRECTORY.create({ idempotent: true });

  const payload = {
    syncedLyrics: lyrics.syncedLyrics || null,
    plainLyrics: lyrics.plainLyrics || null,
    trackName: lyrics.trackName || track.title,
    artistName: lyrics.artistName || track.artist,
    albumName: lyrics.albumName?.trim() || '',
    savedAt: new Date().toISOString(),
  };
  const file = new File(LYRIC_DIRECTORY, `${track.id}.json`);
  await file.write(JSON.stringify(payload));
  return payload;
}

export async function fetchLyricsOvhFallback(track) {
  const artist = (track.artist || 'Various Artists').trim();
  const title = (track.title || '').trim();
  if (!title) return null;
  const response = await fetch(
    `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
    { headers: { 'User-Agent': 'MusicStudentApp v1.0', Accept: 'application/json' } }
  );
  if (!response.ok) throw new Error(`Lyrics.ovh returned ${response.status}`);
  const payload = await response.json();
  const plainLyrics = payload?.lyrics?.trim() || '';
  return plainLyrics
    ? { trackName: title, artistName: artist, plainLyrics, syncedLyrics: null, albumName: '' }
    : null;
}

export async function fetchAndCacheLyrics(track) {
  const cached = await loadCachedLyrics(track);
  if (cached?.syncedLyrics || cached?.plainLyrics) return cached;

  const query = (track.query || '').trim();
  try {
    const response = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'MusicStudentApp v1.0', Accept: 'application/json' },
    });
    if (response.ok) {
      const results = await response.json();
      const bestMatch = Array.isArray(results)
        ? results.find((result) => result.syncedLyrics)
          || results.find((result) => result.plainLyrics)
          || results[0]
        : null;
      if (bestMatch?.syncedLyrics || bestMatch?.plainLyrics) {
        return saveLyricsToCache(track, {
          syncedLyrics: bestMatch.syncedLyrics || null,
          plainLyrics: bestMatch.plainLyrics || null,
          trackName: bestMatch.trackName || track.title,
          artistName: bestMatch.artistName || track.artist,
          albumName: bestMatch.albumName?.trim() || '',
        });
      }
    }
  } catch (error) {
    console.warn('LRCLIB lookup failed:', error);
  }

  const fallback = await fetchLyricsOvhFallback(track).catch((error) => {
    console.warn('Lyrics.ovh fallback failed:', error);
    return null;
  });
  return fallback ? saveLyricsToCache(track, fallback) : null;
}

export async function searchLyricsManually(query, currentTrack) {
  let matches = [];
  try {
    const response = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'MusicStudentApp v1.0', Accept: 'application/json' },
    });
    if (response.ok) {
      const results = await response.json();
      matches = Array.isArray(results)
        ? results.filter((match) => match?.syncedLyrics || match?.plainLyrics).slice(0, 12)
        : [];
    }
  } catch (error) {
    console.warn('Manual LRCLIB search failed:', error);
  }
  if (matches.length) return { matches, error: '' };

  try {
    const parts = query.split(/\s+[—-]\s+/);
    const fallback = await fetchLyricsOvhFallback({
      id: currentTrack.id,
      title: parts.length > 1 ? parts[0].trim() : currentTrack.title,
      artist: parts.length > 1 ? parts[1].trim() : currentTrack.artist,
      query,
    });
    if (fallback?.plainLyrics) {
      return {
        matches: [{
          id: 'lyrics-ovh',
          trackName: fallback.trackName,
          artistName: fallback.artistName,
          plainLyrics: fallback.plainLyrics,
          syncedLyrics: null,
          albumName: '',
        }],
        error: '',
      };
    }
    return {
      matches: [],
      error: 'No LRCLIB or secondary lyrics were found. Try another title or paste lyrics below.',
    };
  } catch (error) {
    console.warn('Manual lyrics.ovh fallback failed:', error);
    return {
      matches: [],
      error: 'LRCLIB found nothing and the fallback failed. Paste lyrics manually below.',
    };
  }
}

export async function loadJsonFile(file, label) {
  try {
    if (!file.exists) return {};
    const value = JSON.parse(await file.text());
    return value && typeof value === 'object' ? value : {};
  } catch (error) {
    console.warn(`${label} load failed:`, error);
    return {};
  }
}

export async function saveTrackMetadata(metadata) {
  try {
    await TRACK_META_FILE.write(JSON.stringify(metadata));
  } catch (error) {
    console.warn('Track metadata save failed:', error);
  }
}

export function savePlayHistory(history) {
  return PLAY_HISTORY_FILE.write(JSON.stringify(history));
}
