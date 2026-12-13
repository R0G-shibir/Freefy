import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ActivityIndicator,
  FlatList,
  Animated,
  Pressable,
  TextInput,
  Modal,
  Dimensions,
  BackHandler,
} from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';
import { BlurView } from 'expo-blur';
import * as MediaLibrary from 'expo-media-library';

const LYRIC_DIRECTORY = new Directory(Paths.document, 'lyrics');

function stableTrackId(uri) {
  const value = String(uri || '');
  let hash = 5381;
  for (let i = 0; i < value.length; i += 1) {
    hash = ((hash << 5) - hash + value.charCodeAt(i)) | 0;
  }
  return `phone-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function cleanPhoneTrackName(filename) {
  return String(filename || 'Phone track')
    .replace(/\.[^/.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ') 
    .trim() || 'Phone track';
}
const PLAY_HISTORY_FILE = new File(Paths.document, 'play_history.json');
const TRACK_META_FILE = new File(Paths.document, 'track_meta.json');

function timestampValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : 0;
  }
  return 0;
}



function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
}

function AnimatedLyricLine({ text, active, past, upcoming, onPress, onLayout }) {
  const activeOpacity = useRef(new Animated.Value(active ? 1 : past ? 0.28 : upcoming ? 0.62 : 0.45)).current;
  const indicatorOpacity = useRef(new Animated.Value(active ? 1 : 0)).current;
  const pressOpacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(activeOpacity, {
        toValue: active ? 1 : past ? 0.28 : upcoming ? 0.62 : 0.45,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.timing(indicatorOpacity, {
        toValue: active ? 1 : 0,
        duration: 180,
        useNativeDriver: true,
      }),
    ]).start();
  }, [active, past, upcoming, activeOpacity, indicatorOpacity]);

  const onPressIn = () => {
    Animated.timing(pressOpacity, {
      toValue: 0.72,
      duration: 90,
      useNativeDriver: true,
    }).start();
  };

  const onPressOut = () => {
    Animated.timing(pressOpacity, {
      toValue: 1,
      duration: 140,
      useNativeDriver: true,
    }).start();
  };

  return (
    <Pressable
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      onLayout={onLayout}
      style={active ? styles.activeLyricRow : undefined}
    >
      <Animated.View style={[styles.lyricRowInner, { opacity: pressOpacity }]}>
        <Animated.View
          style={[styles.lyricIndicator, { opacity: indicatorOpacity }]}
          pointerEvents="none"
        />
        <Animated.Text
          includeFontPadding
          style={[
            styles.lyricLine,
            active && styles.activeLyricLine,
            { opacity: activeOpacity },
          ]}
        >
          {text}
        </Animated.Text>
      </Animated.View>
    </Pressable>
  );
}

function parseLRC(lrcText) {
  if (!lrcText) return [];
  const parsed = [];
  const timestampRegex = /\[(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?\]/g;

  for (const [sourceIndex, line] of lrcText.split(/\r?\n/).entries()) {
    const timestamps = [];
    let timestampMatch;
    while ((timestampMatch = timestampRegex.exec(line)) !== null) {
      const minutes = parseInt(timestampMatch[1], 10);
      const seconds = parseInt(timestampMatch[2], 10);
      const fraction = timestampMatch[3] || '';
      const milliseconds = fraction
        ? fraction.length === 1
          ? parseInt(fraction, 10) * 100
          : fraction.length === 2
            ? parseInt(fraction, 10) * 10
            : parseInt(fraction, 10)
        : 0;
      timestamps.push(minutes * 60 + seconds + milliseconds / 1000);
    }

    if (timestamps.length === 0) continue;
    const text = line.replace(timestampRegex, '').trim();
    if (!text) continue;

    timestamps.forEach((time) => {
      parsed.push({ time, text, sourceIndex });
    });
  }

  return parsed.sort((a, b) => a.time - b.time);
}

async function loadCachedLyrics(track) {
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

async function saveLyricsToCache(track, lyrics) {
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

async function fetchLyricsOvhFallback(track) {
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

async function fetchAndCacheLyrics(track) {
  const cached = await loadCachedLyrics(track);
  if (cached?.syncedLyrics || cached?.plainLyrics) return cached;

  const query = (track.query || '').trim();
  try {
    const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'MusicStudentApp v1.0', Accept: 'application/json' },
    });
    if (res.ok) {
      const results = await res.json();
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

function MusicApp() {
  const [currentSong, setCurrentSong] = useState(null);
  const [syncedLyrics, setSyncedLyrics] = useState([]);
  const [plainLyrics, setPlainLyrics] = useState('');
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const [lyricSource, setLyricSource] = useState(null);
  const [playNextQueue, setPlayNextQueue] = useState([]);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const progressWidthRef = useRef(0);
  const scrubTargetRef = useRef(0);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const autoScrollPauseRef = useRef(null);
  const [searchLyricsOpen, setSearchLyricsOpen] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [manualResults, setManualResults] = useState([]);
  const [pastedLyrics, setPastedLyrics] = useState('');
  const [searchingLyrics, setSearchingLyrics] = useState(false);
  const [lyricError, setLyricError] = useState('');
  const [tracksOpen, setTracksOpen] = useState(false);
  const [trackQuery, setTrackQuery] = useState('');
  const [trackSort, setTrackSort] = useState('Default');
  const [playHistory, setPlayHistory] = useState({});
  const [trackMeta, setTrackMeta] = useState({});
  const [editMetaOpen, setEditMetaOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editArtist, setEditArtist] = useState('');
  const [artistFilter, setArtistFilter] = useState('');
  const [albumName, setAlbumName] = useState('');
  const [phoneTracks, setPhoneTracks] = useState([]);
  const [phoneScanStatus, setPhoneScanStatus] = useState('');
  const lastRecordedPlayRef = useRef('');
  const drawerWidth = Math.min(Dimensions.get('window').width * 0.82, 340);
  const drawerOffset = useRef(new Animated.Value(-340)).current;
  const insets = useSafeAreaInsets();
  const lyricsRef = useRef(null);
  const activeLyricYRef = useRef(95);
  const lyricsRequestRef = useRef(0);
  const shouldAutoPlayRef = useRef(false);
  const finishHandledRef = useRef(false);
  const currentSongRef = useRef(null);
  const playNextQueueRef = useRef([]);
  const advanceRef = useRef(null);

  const getDisplayTrack = (track) => {
    const meta = trackMeta?.[track.id];
    return meta
      ? { ...track, title: meta.title || track.title, artist: meta.artist || track.artist }
      : track;
  };

  const openTrackMetaEditor = () => {
    if (!currentSong) return;
    const display = getDisplayTrack(currentSong);
    setEditTitle(display.title);
    setEditArtist(display.artist);
    setEditMetaOpen(true);
  };

  const saveTrackMeta = async () => {
    if (!currentSong) return;
    const title = editTitle.trim();
    const artist = editArtist.trim();
    if (!title && !artist) return;

    const display = getDisplayTrack(currentSong);
    const nextMeta = {
      ...trackMeta,
      [currentSong.id]: {
        title: title || display.title,
        artist: artist || display.artist,
      },
    };
    setTrackMeta(nextMeta);
    setEditMetaOpen(false);
    const nextTitle = title || display.title;
    const nextArtist = artist || display.artist;
    setCurrentSong((song) => song ? {
      ...song,
      title: nextTitle,
      artist: nextArtist,
      query: `${nextTitle} ${nextArtist}`.trim(),
    } : song);

    try {
      await TRACK_META_FILE.write(JSON.stringify(nextMeta));
    } catch (error) {
      console.warn('Track metadata save failed:', error);
    }
  };

  const recordTrackPlayed = async (track) => {
    if (!track?.id) return;
    const now = Date.now();
    setPlayHistory((history) => {
      const nextHistory = { ...(history || {}), [track.id]: now };
      PLAY_HISTORY_FILE.write(JSON.stringify(nextHistory)).catch(console.warn);
      return nextHistory;
    });
  };

  const player = useAudioPlayer(null, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        if (!TRACK_META_FILE.exists) return;
        const meta = JSON.parse(await TRACK_META_FILE.text());
        if (mounted && meta && typeof meta === 'object') setTrackMeta(meta);
      } catch (error) {
        console.warn('Track metadata load failed:', error);
      }
    })();
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        if (!PLAY_HISTORY_FILE.exists) return;
        const history = JSON.parse(await PLAY_HISTORY_FILE.text());
        if (mounted && history && typeof history === 'object') setPlayHistory(history);
      } catch (error) {
        console.warn('Play history load failed:', error);
      }
    })();
    return () => { mounted = false; };
  }, []);

  const allTracks = useMemo(
    () => [...phoneTracks],
    [phoneTracks]
  );

  const scanPhoneAudio = async () => {
    setPhoneScanStatus('Scanning…');
    try {
      const permission = await MediaLibrary.requestPermissionsAsync(false, ['audio']);
      if (!permission.granted) {
        setPhoneScanStatus('Permission needed');
        return;
      }

      const found = [];
      let after = undefined;
      do {
        const page = await MediaLibrary.getAssetsAsync({
          first: 250,
          after,
          mediaType: 'audio',
          sortBy: ['modificationTime', true],
        });
        for (const asset of page.assets) {
          if (!/\.mp3$/i.test(asset.filename || asset.uri || '')) continue;
          const info = await MediaLibrary.getAssetInfoAsync(asset, { shouldDownloadFromNetwork: false });
          const uri = info.localUri || asset.uri;
          if (!uri) continue;
          const title = cleanPhoneTrackName(asset.filename);
          found.push({
            id: stableTrackId(uri),
            title,
            artist: 'Phone storage',
            query: title,
            uri,
            modifiedAt: asset.modificationTime || 0,
            addedAt: asset.creationTime || 0,
            phoneAsset: true,
          });
        }
        after = page.hasNextPage ? page.endCursor : undefined;
      } while (after);

      const unique = found.filter((track, index, list) =>
        list.findIndex((item) => item.id === track.id) === index
      );
      setPhoneTracks(unique);
      setPhoneScanStatus(unique.length ? `${unique.length} found` : 'No MP3s found');
    } catch (error) {
      console.warn('Phone MP3 scan failed:', error);
      setPhoneScanStatus('Scan failed');
    }
  };

  useEffect(() => {
    scanPhoneAudio();
  }, []);

  useEffect(() => {
    setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
    }).catch(console.warn);
  }, []);

  useEffect(() => {
    currentSongRef.current = currentSong;
  }, [currentSong]);

  useEffect(() => {
    playNextQueueRef.current = playNextQueue;
  }, [playNextQueue]);

  useEffect(() => {
    if (currentSong?.source) {
      player.replace(currentSong.source);
    } else if (currentSong?.uri) {
      player.replace({ uri: currentSong.uri });
    }
  }, [currentSong, player]);

  useEffect(() => {
    if (currentSong && status?.isLoaded && shouldAutoPlayRef.current) {
      shouldAutoPlayRef.current = false;
      recordTrackPlayed(currentSong);
      lastRecordedPlayRef.current = currentSong.id;
      player.play();
    }
  }, [currentSong, status?.isLoaded, player]);

  useEffect(() => {
    if (status?.playing && currentSong && lastRecordedPlayRef.current !== currentSong.id) {
      lastRecordedPlayRef.current = currentSong.id;
      recordTrackPlayed(currentSong);
    }
  }, [status?.playing, currentSong]);

  useEffect(() => {
    if (!currentSong) return;
    const finished = status?.didJustFinish
      || (status?.duration > 0 && status?.currentTime >= status.duration);
    if (finished && !finishHandledRef.current) {
      finishHandledRef.current = true;
      playNextTrack();
    } else if (!finished) {
      finishHandledRef.current = false;
    }
  }, [status?.didJustFinish, status?.currentTime, status?.duration, currentSong, playNextQueue]);

  const applyLyrics = (lyrics) => {
    setAlbumName(lyrics?.albumName?.trim() || '');
    setSyncedLyrics(lyrics?.syncedLyrics ? parseLRC(lyrics.syncedLyrics) : []);
    setPlainLyrics(lyrics?.plainLyrics || '');
    setLyricError(
      lyrics?.syncedLyrics || lyrics?.plainLyrics
        ? ''
        : 'No synced or plain lyrics were found.'
    );
  };

  const closeLyricSearch = () => {
    setSearchLyricsOpen(false);
    setManualResults([]);
    setPastedLyrics('');
  };

  const openLyricSearch = () => {
    if (!currentSong) return;
    setManualQuery(`${currentSong.title} ${currentSong.artist}`.trim());
    setManualResults([]);
    setPastedLyrics('');
    setLyricError('');
    setSearchLyricsOpen(true);
  };

  useEffect(() => {
    if (!searchLyricsOpen) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeLyricSearch();
      return true;
    });
    return () => subscription.remove();
  }, [searchLyricsOpen]);

  const searchLyricsManually = async () => {
    const query = manualQuery.trim();
    if (!query || !currentSong) return;
    setSearchingLyrics(true);
    setManualResults([]);
    setLyricError('');

    let lrclibMatches = [];
    try {
      const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {
        headers: { 'User-Agent': 'MusicStudentApp v1.0', Accept: 'application/json' },
      });
      if (res.ok) {
        const results = await res.json();
        lrclibMatches = Array.isArray(results)
          ? results.filter((match) => match?.syncedLyrics || match?.plainLyrics).slice(0, 12)
          : [];
      }
    } catch (err) {
      console.warn('Manual LRCLIB search failed:', err);
    }

    if (lrclibMatches.length > 0) {
      setManualResults(lrclibMatches);
      setSearchingLyrics(false);
      return;
    }

    try {
      const parts = query.split(/\s+[—-]\s+/);
      const fallbackTrack = {
        id: currentSong.id,
        title: parts.length > 1 ? parts[0].trim() : currentSong.title,
        artist: parts.length > 1 ? parts[1].trim() : currentSong.artist,
        query,
      };
      const fallback = await fetchLyricsOvhFallback(fallbackTrack);
      if (fallback?.plainLyrics) {
        setManualResults([{
          id: 'lyrics-ovh',
          trackName: fallback.trackName,
          artistName: fallback.artistName,
          plainLyrics: fallback.plainLyrics,
          syncedLyrics: null,
          albumName: '',
        }]);
      } else {
        setLyricError('No LRCLIB or secondary lyrics were found. Try another title or paste lyrics below.');
      }
    } catch (err) {
      console.warn('Manual lyrics.ovh fallback failed:', err);
      setLyricError('LRCLIB found nothing and the fallback failed. Paste lyrics manually below.');
    } finally {
      setSearchingLyrics(false);
    }
  };

  const selectManualLyrics = async (match) => {
    if (!currentSong) return;
    const lyrics = {
      syncedLyrics: match.syncedLyrics || null,
      plainLyrics: match.plainLyrics || null,
      albumName: match.albumName?.trim() || '',
    };
    if (!lyrics.syncedLyrics && !lyrics.plainLyrics) {
      setLyricError('The selected result has neither synced nor plain lyrics.');
      return;
    }
    await saveLyricsToCache(currentSong, {
      ...lyrics,
      trackName: match.trackName || currentSong.title,
      artistName: match.artistName || currentSong.artist,
      albumName: match.albumName?.trim() || '',
    });
    applyLyrics(lyrics);
    setLyricSource('Saved Offline');
    setSearchLyricsOpen(false);
    setManualResults([]);
    setLyricError('');
  };

  const savePastedLyrics = async () => {
    if (!currentSong) return;
    const text = pastedLyrics.trim();
    if (!text) {
      setLyricError('Paste or enter lyrics before saving.');
      return;
    }

    const parsed = parseLRC(text);
    const hasSyncedLines = parsed.length > 0;
    const payload = {
      syncedLyrics: hasSyncedLines ? text : null,
      plainLyrics: hasSyncedLines ? null : text,
      trackName: currentSong.title,
      artistName: currentSong.artist,
      albumName: albumName?.trim() || '',
    };

    await saveLyricsToCache(currentSong, payload);
    applyLyrics(payload);
    setLyricSource('Saved Offline');
    setLyricError('');
    closeLyricSearch();
  };

  const handleSelectSong = async (song) => {
    const requestId = ++lyricsRequestRef.current;
    shouldAutoPlayRef.current = true;
    finishHandledRef.current = false;
    setCurrentSong(song);
    setSyncedLyrics([]);
    setPlainLyrics('');
    setAlbumName('');
    setLyricSource(null);
    setSearchLyricsOpen(false);
    setManualResults([]);
    setLyricError('');
    setLoadingLyrics(true);
    setManualQuery(`${song.title} ${song.artist}`.trim());

    try {
      const cached = await loadCachedLyrics(song);
      if (requestId !== lyricsRequestRef.current) return;

      if (cached) {
        applyLyrics(cached);
        setLyricSource('Saved Offline');
        if (!cached.syncedLyrics && !cached.plainLyrics) {
          setManualQuery(`${song.title} ${song.artist}`.trim());
          setSearchLyricsOpen(true);
        }
      } else {
        const fetched = await fetchAndCacheLyrics(song);
        if (requestId !== lyricsRequestRef.current) return;
        if (fetched?.syncedLyrics || fetched?.plainLyrics) {
          applyLyrics(fetched);
          setLyricSource('Saved Offline');
        } else {
          applyLyrics(null);
          setLyricSource(null);
          setManualQuery(`${song.title} ${song.artist}`.trim());
          setSearchLyricsOpen(true);
        }
      }
    } catch (err) {
      if (requestId === lyricsRequestRef.current) {
        console.log('Lyrics fetch failed:', err);
        setLyricSource(null);
        setLyricError('Lyrics lookup failed. Check your network connection or search manually.');
      }
    } finally {
      if (requestId === lyricsRequestRef.current) setLoadingLyrics(false);
    }
  };

  const addToPlayNext = (track) => {
    setPlayNextQueue((queue) => {
      if (queue.some((item) => item.id === track.id)) return queue;
      const nextQueue = [...queue, track];
      playNextQueueRef.current = nextQueue;
      return nextQueue;
    });
    fetchAndCacheLyrics(track).catch(() => {});
  };

  const playNextTrack = () => {
    let nextTrack = null;
    const queued = playNextQueueRef.current;
    if (queued.length > 0) {
      nextTrack = queued[0];
      const nextQueue = queued.slice(1);
      playNextQueueRef.current = nextQueue;
      setPlayNextQueue(nextQueue);
    } else {
      const active = currentSongRef.current;
      if (active) {
        const index = allTracks.findIndex((track) => track.id === active.id);
        nextTrack = allTracks[(index + 1) % allTracks.length];
      } else {
        nextTrack = allTracks[0];
      }
    }
    if (nextTrack) handleSelectSong(nextTrack);
  };
  advanceRef.current = playNextTrack;

  useEffect(() => {
    const subscription = player.addListener?.('playbackStatusUpdate', (eventStatus) => {
      const finished = eventStatus.didJustFinish
        || (eventStatus.duration > 0 && eventStatus.currentTime >= eventStatus.duration);
      if (finished && !finishHandledRef.current) {
        finishHandledRef.current = true;
        advanceRef.current?.();
      } else if (!finished) {
        finishHandledRef.current = false;
      }
    });
    return () => subscription?.remove?.();
  }, [player]);

  const playPreviousTrack = () => {
    if (!currentSong) {
      handleSelectSong(allTracks[0]);
      return;
    }
    const index = allTracks.findIndex((track) => track.id === currentSong.id);
    handleSelectSong(allTracks[(index - 1 + allTracks.length) % allTracks.length]);
  };

  const activeLineIndex = useMemo(() => {
    if (!syncedLyrics.length || !status?.currentTime) return -1;
    let idx = -1;
    for (let i = 0; i < syncedLyrics.length; i++) {
      if (status.currentTime >= syncedLyrics[i].time) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [syncedLyrics, status?.currentTime]);

  const pauseLyricAutoScroll = () => {
    if (autoScrollPauseRef.current) clearTimeout(autoScrollPauseRef.current);
    autoScrollPauseRef.current = setTimeout(() => {
      autoScrollPauseRef.current = null;
    }, 4000);
  };

  useEffect(() => () => {
    if (autoScrollPauseRef.current) clearTimeout(autoScrollPauseRef.current);
  }, []);

  useEffect(() => {
    if (
      activeLineIndex >= 0
      && lyricsRef.current
      && !isScrubbing
      && !autoScrollPauseRef.current
    ) {
      lyricsRef.current.scrollToIndex({
        index: activeLineIndex,
        animated: true,
        viewPosition: 0.5,
      });
    }
  }, [activeLineIndex, isScrubbing]);

  const duration = status?.duration || 0;
  const currentTime = status?.currentTime || 0;

  useEffect(() => {
    if (!isScrubbing) {
      const ratio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
      progressAnim.setValue(ratio);
    }
  }, [currentTime, duration, isScrubbing, progressAnim]);

  const updateScrubPosition = (nativeEvent) => {
    if (!(duration > 0) || !Number.isFinite(duration) || progressWidthRef.current <= 0) return;
    const locationX = nativeEvent?.locationX ?? 0;
    const ratio = Math.max(0, Math.min(1, locationX / progressWidthRef.current));
    scrubTargetRef.current = ratio * duration;
    progressAnim.setValue(ratio);
  };

  const handleScrubGrant = (event) => {
    setIsScrubbing(true);
    updateScrubPosition(event.nativeEvent);
  };

  const handleScrubMove = (event) => {
    updateScrubPosition(event.nativeEvent);
  };

  const handleScrubRelease = (event) => {
    updateScrubPosition(event.nativeEvent);
    const target = Math.max(0, Math.min(duration, scrubTargetRef.current));
    if (duration > 0 && Number.isFinite(duration) && Number.isFinite(target)) {
      player.seekTo(target);
    }
    setIsScrubbing(false);
  };

  const jumpBy = (seconds) => {
    if (!(duration > 0) || !Number.isFinite(duration)) return;
    const target = Math.max(0, Math.min(duration, (currentTime || 0) + seconds));
    if (Number.isFinite(target)) player.seekTo(target);
  };

  const filteredTracks = useMemo(() => {
    const query = trackQuery.trim().toLowerCase();
    let filtered = allTracks.filter((track) => {
      const display = getDisplayTrack(track);
      const matchesQuery = !query
        || `${display.title} ${display.artist}`.toLowerCase().includes(query);
      const matchesArtist = !artistFilter
        || display.artist === artistFilter;
      return matchesQuery && matchesArtist;
    });

    if (trackSort === 'Last Played') {
      filtered.sort((a, b) => {
        const aTime = Number(playHistory[a.id]) || 0;
        const bTime = Number(playHistory[b.id]) || 0;
        return bTime - aTime;
      });
    } else if (trackSort === 'Last Modified') {
      filtered.sort((a, b) =>
        timestampValue(b.modifiedAt) - timestampValue(a.modifiedAt)
      );
    } else if (trackSort === 'Newest') {
      filtered.sort((a, b) =>
        timestampValue(b.addedAt) - timestampValue(a.addedAt)
      );
    } else if (trackSort === 'Artist') {
      filtered.sort((a, b) => {
        const aArtist = getDisplayTrack(a).artist || '';
        const bArtist = getDisplayTrack(b).artist || '';
        const artistCompare = aArtist.localeCompare(bArtist);
        return artistCompare !== 0
          ? artistCompare
          : getDisplayTrack(a).title.localeCompare(getDisplayTrack(b).title);
      });
    }

    return filtered;
  }, [trackQuery, trackSort, playHistory, trackMeta, artistFilter, allTracks]);

  const openTracks = () => {
    setTrackQuery('');
    setTracksOpen(true);
    Animated.timing(drawerOffset, {
      toValue: 0,
      duration: 220,
      useNativeDriver: true,
    }).start();
  };

  const closeTracks = () => {
    Animated.timing(drawerOffset, {
      toValue: -drawerWidth,
      duration: 180,
      useNativeDriver: true,
    }).start(() => setTracksOpen(false));
  };

  const progressWidth = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  return (
    <View style={styles.container}>
      <View style={styles.ambientEmerald} />
      <View style={styles.ambientIndigo} />
      <View style={styles.ambientViolet} />
      <View style={styles.ambientHaze} />

      <SafeAreaView
        edges={['top', 'bottom']}
        style={[
          styles.safeArea,
          { paddingBottom: Math.max(insets.bottom, 12) + 8 },
        ]}
      >
        <View style={styles.headerRow}>
          <TouchableOpacity style={styles.menuButton} onPress={openTracks} activeOpacity={0.75}>
            <Text style={styles.menuIcon}>☰</Text>
            <Text style={styles.menuText}>Tracks</Text>
          </TouchableOpacity>

          <Text style={styles.header}>Music</Text>

          <BlurView tint="dark" intensity={45} style={styles.statusPill}>
            <View style={styles.statusDot} />
            <Text style={styles.statusText}>
              {lyricSource || 'Synced'} · {playNextQueue.length}
            </Text>
          </BlurView>
        </View>

        <BlurView tint="dark" intensity={45} style={styles.playerCard}>
          {currentSong ? (
            <>
              <View style={styles.nowPlayingRow}>
                <View style={styles.trackArtwork}>
                  <Text style={styles.artworkText}>M</Text>
                </View>
                <View style={styles.trackTextWrap}>
                  <TouchableOpacity onPress={openTrackMetaEditor} activeOpacity={0.75}>
                    <Text style={styles.nowTitle} numberOfLines={1}>{getDisplayTrack(currentSong).title}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={openTrackMetaEditor} activeOpacity={0.75}>
                    <Text style={styles.nowArtist} numberOfLines={1}>{getDisplayTrack(currentSong).artist}</Text>
                  </TouchableOpacity>
                  {albumName ? (
                    <Text style={styles.nowAlbum} numberOfLines={1}>{albumName}</Text>
                  ) : null}
                </View>
                <View style={styles.topBadgeWrap}>
                  {lyricSource ? (
                    <View style={styles.cacheBadge}>
                      <Text style={styles.cacheBadgeText}>{lyricSource}</Text>
                    </View>
                  ) : null}
                  <TouchableOpacity style={styles.searchLyricsButton} onPress={openLyricSearch}>
                    <Text style={styles.searchLyricsButtonText}>Search Lyrics</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {searchLyricsOpen ? (
                <BlurView tint="dark" intensity={45} style={styles.manualSearchPanel}>
                  <View style={styles.lyricSearchHeader}>
                    <TouchableOpacity style={styles.lyricSearchBackButton} onPress={closeLyricSearch}>
                      <Text style={styles.lyricSearchBackText}>‹ Back</Text>
                    </TouchableOpacity>
                    <Text style={styles.lyricSearchTitle}>Search Lyrics</Text>
                  </View>

                  <View style={styles.manualSearchRow}>
                    <TextInput
                      value={manualQuery}
                      onChangeText={setManualQuery}
                      onSubmitEditing={searchLyricsManually}
                      placeholder="Song title — artist"
                      placeholderTextColor="rgba(255,255,255,0.38)"
                      returnKeyType="search"
                      style={styles.manualSearchInput}
                    />
                    <TouchableOpacity
                      style={[styles.manualSearchSubmit, !manualQuery.trim() && styles.manualSearchDisabled]}
                      onPress={searchLyricsManually}
                      disabled={!manualQuery.trim() || searchingLyrics}
                    >
                      {searchingLyrics
                        ? <ActivityIndicator size="small" color="#090A0D" />
                        : <Text style={styles.manualSearchSubmitText}>Search</Text>}
                    </TouchableOpacity>
                  </View>
                  <FlatList
                    data={manualResults}
                    keyExtractor={(match, resultIndex) => `lyric-result-${match.id || resultIndex}-${resultIndex}`}
                    style={styles.manualResultsList}
                    contentContainerStyle={styles.manualResultsContent}
                    showsVerticalScrollIndicator
                    keyboardShouldPersistTaps="handled"
                    renderItem={({ item: match, index: resultIndex }) => (
                      <TouchableOpacity
                        key={`${match.id || resultIndex}-${resultIndex}`}
                        style={styles.manualResultRow}
                        activeOpacity={0.75}
                        onPress={() => selectManualLyrics(match)}
                      >
                        <View style={styles.manualResultTextWrap}>
                          <Text style={styles.manualResultTitle} numberOfLines={1}>{match.trackName || 'Unknown track'}</Text>
                          <Text style={styles.manualResultArtist} numberOfLines={1}>{match.artistName || 'Unknown artist'}</Text>
                        </View>
                        <View style={[styles.syncBadge, !match.syncedLyrics && styles.plainBadge]}>
                          <Text style={styles.syncBadgeText}>{match.syncedLyrics ? 'Synced' : 'Plain'}</Text>
                        </View>
                      </TouchableOpacity>
                    )}
                    ListFooterComponent={(
                      <View style={styles.pasteLyricsSection}>
                        <Text style={styles.pasteLyricsTitle}>Paste Lyrics</Text>
                        <TextInput
                          value={pastedLyrics}
                          onChangeText={setPastedLyrics}
                          placeholder="Plain text or [mm:ss.xx] synced lyrics"
                          placeholderTextColor="rgba(255,255,255,0.38)"
                          multiline
                          textAlignVertical="top"
                          style={styles.pasteLyricsInput}
                        />
                        <TouchableOpacity
                          style={[styles.savePastedButton, !pastedLyrics.trim() && styles.manualSearchDisabled]}
                          onPress={savePastedLyrics}
                          disabled={!pastedLyrics.trim()}
                        >
                          <Text style={styles.savePastedText}>Save Lyrics</Text>
                        </TouchableOpacity>
                        {lyricError ? <Text style={styles.lyricErrorText}>{lyricError}</Text> : null}
                      </View>
                    )}
                  />
                </BlurView>
              ) : null}

              <BlurView tint="dark" intensity={45} style={styles.lyricsBox}>
                {loadingLyrics ? (
                  <ActivityIndicator color="#1DB954" />
                ) : syncedLyrics.length > 0 ? (
                  <FlatList
                    ref={lyricsRef}
                    data={syncedLyrics}
                    keyExtractor={(item, index) => `synced-line-${index}-${item.time ?? ''}-${item.sourceIndex ?? ''}`}
                    showsVerticalScrollIndicator={false}
                    nestedScrollEnabled
                    contentContainerStyle={styles.lyricsContent}
                    style={styles.lyricsList}
                    onScrollBeginDrag={pauseLyricAutoScroll}
                    onScrollToIndexFailed={(info) => {
                      const offset = Math.max(0, info.averageItemLength * info.index);
                      lyricsRef.current?.scrollToOffset({ offset, animated: true });
                    }}
                    renderItem={({ item, index }) => (
                      <AnimatedLyricLine
                        text={item.text}
                        active={index === activeLineIndex}
                        past={index < activeLineIndex}
                        upcoming={index > activeLineIndex}
                        onPress={() => player.seekTo(item.time)}
                        onLayout={index === activeLineIndex ? (event) => {
                          activeLyricYRef.current = event.nativeEvent.layout.y;
                        } : undefined}
                      />
                    )}
                  />
                ) : plainLyrics ? (
                  <FlatList
                    data={plainLyrics.split(/\r?\n/).filter((line) => line.trim())}
                    keyExtractor={(item, index) => `plain-line-${index}-${item.length}-${item.slice(0, 12)}`}
                    showsVerticalScrollIndicator={false}
                    nestedScrollEnabled
                    contentContainerStyle={styles.lyricsContent}
                    style={styles.lyricsList}
                    renderItem={({ item }) => (
                      <Text style={styles.lyricLine} includeFontPadding>
                        {item.trim()}
                      </Text>
                    )}
                  />
                ) : (
                  <Text style={[styles.mutedText, lyricError ? styles.lyricErrorText : null]}>
                    {lyricError || 'No lyrics found.'}
                  </Text>
                )}
              </BlurView>

              <View
                style={styles.progressWrap}
                onLayout={(event) => { progressWidthRef.current = event.nativeEvent.layout.width; }}
                onStartShouldSetResponder={() => duration > 0}
                onMoveShouldSetResponder={() => duration > 0}
                onResponderGrant={handleScrubGrant}
                onResponderMove={handleScrubMove}
                onResponderRelease={handleScrubRelease}
                onResponderTerminate={handleScrubRelease}
              >
                <View style={styles.progressTrack}>
                  <Animated.View style={[styles.progressFill, { width: progressWidth }]} />
                </View>
                <View style={styles.timeRow}>
                  <Text style={styles.timeText}>{formatTime(currentTime)}</Text>
                  <Text style={styles.timeText}>{formatTime(duration)}</Text>
                </View>
              </View>

              <View style={styles.transportRow}>
                <TouchableOpacity style={styles.jumpButton} onPress={() => jumpBy(-10)}>
                  <Text style={styles.jumpText}>-10s</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.transportSideButton} onPress={playPreviousTrack}>
                  <Text style={styles.transportSideText}>◀</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.playButton, status?.isBuffering && styles.playButtonDisabled]}
                  onPress={() => {
                    if (status?.playing) {
                      player.pause();
                    } else {
                      if (currentSong) recordTrackPlayed(currentSong);
                      lastRecordedPlayRef.current = currentSong?.id || '';
                      player.play();
                    }
                  }}
                  activeOpacity={0.85}
                >
                  <Text style={styles.playButtonText}>{status?.playing ? 'Ⅱ' : '▶'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.transportSideButton} onPress={playNextTrack}>
                  <Text style={styles.transportSideText}>▶</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.jumpButton} onPress={() => jumpBy(10)}>
                  <Text style={styles.jumpText}>+10s</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <View style={styles.emptyPlayer}>
              <Text style={styles.emptyTitle}>Choose a track</Text>
              <Text style={styles.mutedText}>Open Tracks and select a local track</Text>
            </View>
          )}
        </BlurView>

        {playNextQueue.length > 0 ? (
          <BlurView tint="dark" intensity={45} style={styles.upNextPill}>
            <Text style={styles.upNextLabel}>Up Next</Text>
            <Text style={styles.upNextTitle} numberOfLines={1}>{playNextQueue[0].title}</Text>
          </BlurView>
        ) : null}
      </SafeAreaView>

      <Modal visible={tracksOpen} transparent animationType="none" onRequestClose={closeTracks}>
        <View style={styles.drawerRoot}>
          <TouchableOpacity
            activeOpacity={1}
            style={styles.drawerBackdrop}
            onPress={closeTracks}
          />
          <Animated.View
            style={[
              styles.drawer,
              {
                width: drawerWidth,
                paddingTop: insets.top + 12,
                paddingBottom: Math.max(insets.bottom, 12) + 8,
                transform: [{ translateX: drawerOffset }],
              },
            ]}
          >
            <View style={styles.drawerHeader}>
              <Text style={styles.drawerTitle}>Local Tracks</Text>
              <TouchableOpacity style={styles.drawerClose} onPress={closeTracks}>
                <Text style={styles.drawerCloseText}>×</Text>
              </TouchableOpacity>
            </View>

            <TextInput
              value={trackQuery}
              onChangeText={setTrackQuery}
              placeholder="Search tracks"
              placeholderTextColor="rgba(255,255,255,0.38)"
              style={styles.trackSearchInput}
              returnKeyType="search"
            />

            <View style={styles.phoneScanRow}>
              <TouchableOpacity style={styles.phoneScanButton} onPress={scanPhoneAudio}>
                <Text style={styles.phoneScanText}>Scan Phone MP3s</Text>
              </TouchableOpacity>
              {phoneScanStatus ? (
                <Text style={styles.phoneScanStatus}>{phoneScanStatus}</Text>
              ) : null}
            </View>

            <View style={styles.sortPillsRow}>
              {['Default', 'Last Played', 'Last Modified', 'Newest', 'Artist'].map((sort) => (
                <TouchableOpacity
                  key={sort}
                  style={[styles.sortPill, trackSort === sort && styles.sortPillActive]}
                  onPress={() => setTrackSort(sort)}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.sortPillText, trackSort === sort && styles.sortPillTextActive]}>
                    {sort}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {artistFilter ? (
              <TouchableOpacity
                style={styles.artistFilterPill}
                onPress={() => setArtistFilter('')}
                activeOpacity={0.75}
              >
                <Text style={styles.artistFilterText}>Showing: {artistFilter}  ×</Text>
              </TouchableOpacity>
            ) : null}

            <FlatList
              data={filteredTracks}
              keyExtractor={(track) => track.id}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.trackListContent}
              renderItem={({ item }) => {
                const isSelected = currentSong?.id === item.id;
                const displayTrack = getDisplayTrack(item);
                return (
                  <TouchableOpacity
                    style={[styles.songRow, isSelected && styles.selectedSongRow]}
                    activeOpacity={0.75}
                    onPress={() => {
                      handleSelectSong(item);
                      closeTracks();
                    }}
                  >
                    <View style={styles.songTextWrap}>
                      <Text style={[styles.songTitle, isSelected && styles.selectedText]} numberOfLines={1}>
                        {displayTrack.title}
                      </Text>
                      <TouchableOpacity
                        onPress={() => setArtistFilter(displayTrack.artist)}
                        hitSlop={{ top: 5, bottom: 5, left: 2, right: 2 }}
                      >
                        <Text style={styles.songArtist} numberOfLines={1}>{displayTrack.artist}</Text>
                      </TouchableOpacity>
                    </View>
                    <BlurView tint="dark" intensity={45} style={styles.playNextButton}>
                      <TouchableOpacity
                        onPress={() => addToPlayNext(item)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Text style={styles.playNextText}>Play Next</Text>
                      </TouchableOpacity>
                    </BlurView>
                  </TouchableOpacity>
                );
              }}
              ListEmptyComponent={(
                <Text style={styles.drawerEmpty}>No matching tracks</Text>
              )}
            />
          </Animated.View>
        </View>
      </Modal>

      <Modal
        visible={editMetaOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setEditMetaOpen(false)}
      >
        <View style={styles.metaModalBackdrop}>
          <BlurView tint="dark" intensity={45} style={styles.metaModalCard}>
            <Text style={styles.metaModalTitle}>Edit Track Details</Text>
            <TextInput
              value={editTitle}
              onChangeText={setEditTitle}
              placeholder="Song title"
              placeholderTextColor="rgba(255,255,255,0.38)"
              style={styles.metaInput}
            />
            <TextInput
              value={editArtist}
              onChangeText={setEditArtist}
              placeholder="Artist name"
              placeholderTextColor="rgba(255,255,255,0.38)"
              style={styles.metaInput}
            />
            <View style={styles.metaModalActions}>
              <TouchableOpacity
                style={styles.metaCancelButton}
                onPress={() => setEditMetaOpen(false)}
              >
                <Text style={styles.metaCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.metaSaveButton} onPress={saveTrackMeta}>
                <Text style={styles.metaSaveText}>Save</Text>
              </TouchableOpacity>
            </View>
          </BlurView>
        </View>
      </Modal>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <MusicApp />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, paddingHorizontal: 16 },
  container: { flex: 1, backgroundColor: '#0B0D12' },
  ambientEmerald: {
    position: 'absolute', width: 260, height: 260, borderRadius: 130,
    backgroundColor: 'rgba(38,166,120,0.075)', top: -145, right: -125,
  },
  ambientIndigo: {
    position: 'absolute', width: 320, height: 320, borderRadius: 160,
    backgroundColor: 'rgba(68,86,137,0.065)', top: 220, left: -210,
  },
  ambientViolet: {
    position: 'absolute', width: 240, height: 240, borderRadius: 120,
    backgroundColor: 'rgba(112,94,148,0.050)', bottom: -80, right: -150,
  },
  ambientHaze: {
    position: 'absolute', width: '100%', height: 210, top: 52,
    backgroundColor: 'rgba(196,210,225,0.012)',
  },
  headerRow: {
    height: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  header: { color: '#FFFFFF', fontSize: 24, fontWeight: '800', letterSpacing: -0.5 },
  statusPill: {
    flexDirection: 'row', alignItems: 'center', height: 32, paddingHorizontal: 10,
    borderRadius: 16, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)',
  },
  statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#1DB954', marginRight: 7 },
  statusText: { color: 'rgba(255,255,255,0.82)', fontSize: 11, fontWeight: '700' },
  scrollContent: { paddingBottom: 28 },
  playerCard: {
    flex: 1, backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 24,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)', padding: 16, marginBottom: 10,
    overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.38, shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 }, elevation: 10,
  },
  nowPlayingRow: { flexDirection: 'row', alignItems: 'center', minHeight: 62 },
  trackArtwork: {
    width: 54, height: 54, borderRadius: 16,
    backgroundColor: 'rgba(29,185,84,0.16)', borderWidth: 1,
    borderColor: 'rgba(29,185,84,0.30)', alignItems: 'center', justifyContent: 'center',
  },
  artworkText: { color: '#1DB954', fontSize: 21, fontWeight: '900' },
  trackTextWrap: { flex: 1, marginLeft: 12 },
  nowTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', letterSpacing: -0.2 },
  nowArtist: { color: '#A7A7A7', fontSize: 13, marginTop: 4 },
  nowAlbum: { color: 'rgba(255,255,255,0.42)', fontSize: 11, marginTop: 3 },
  progressWrap: { marginTop: 14 },
  progressTrack: { height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  progressFill: { height: 5, borderRadius: 3, backgroundColor: '#1DB954' },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 7 },
  timeText: { color: 'rgba(255,255,255,0.62)', fontSize: 11, fontWeight: '600' },
  transportRow: { height: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  transportSideButton: {
    width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
  },
  transportSideText: { color: 'rgba(255,255,255,0.82)', fontSize: 17, fontWeight: '700' },
  playButton: {
    width: 58, height: 58, borderRadius: 29, marginHorizontal: 18,
    backgroundColor: '#1DB954', alignItems: 'center', justifyContent: 'center',
    shadowColor: '#1DB954', shadowOpacity: 0.42, shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 }, elevation: 8,
  },
  playButtonDisabled: { opacity: 0.65 },
  playButtonText: { color: '#090A0D', fontSize: 19, fontWeight: '900' },
  upNextPill: {
    height: 44, borderRadius: 22, overflow: 'hidden', flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 14, marginBottom: 10, backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)',
  },
  upNextLabel: { color: '#1DB954', fontSize: 11, fontWeight: '900', marginRight: 9 },
  upNextTitle: { flex: 1, color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  lyricsBox: {
    flex: 1, minHeight: 140, borderRadius: 24, overflow: 'hidden', paddingHorizontal: 14,
    alignItems: 'center', justifyContent: 'center', marginBottom: 18,
    backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)', shadowColor: '#000', shadowOpacity: 0.28,
    shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 7,
  },
  lyricsList: { width: '100%' },
  lyricsContent: { paddingVertical: 58 },
  trackList: { flex: 1 },
  trackListContent: { paddingBottom: 16 },
  lyricRowInner: {
    width: '100%', minHeight: 32, flexDirection: 'row', alignItems: 'center',
  },
  activeLyricRow: {
    width: '100%', borderRadius: 12,
    backgroundColor: 'rgba(29,185,84,0.08)',
  },
  lyricIndicator: {
    width: 3, height: 22, borderRadius: 2, marginRight: 8,
    backgroundColor: '#1DB954',
  },
  lyricLine: {
    flex: 1, flexShrink: 1, maxWidth: '100%',
    color: 'rgba(255,255,255,0.62)', fontSize: 15, lineHeight: 24,
    marginVertical: 4, textAlign: 'left', fontWeight: '600',
  },
  activeLyricLine: {
    color: '#FFFFFF', fontSize: 18, lineHeight: 28, fontWeight: '900',
    textShadowColor: 'rgba(29,185,84,0.55)', textShadowRadius: 8,
  },
  mutedText: { color: 'rgba(255,255,255,0.50)', fontSize: 13, textAlign: 'center' },
  lyricErrorText: { color: '#FF9F68', fontSize: 12, lineHeight: 20 },
  emptyPlayer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', marginBottom: 6 },
  sectionTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', marginBottom: 10 },
  songRow: {
    height: 68, flexDirection: 'row', alignItems: 'center', backgroundColor: '#181818',
    borderRadius: 16, marginBottom: 8, paddingHorizontal: 10,
  },
  selectedSongRow: { backgroundColor: '#202321', borderWidth: 1, borderColor: 'rgba(29,185,84,0.48)' },
  smallArtwork: {
    width: 48, height: 48, borderRadius: 12, backgroundColor: '#282828',
    alignItems: 'center', justifyContent: 'center',
  },
  selectedArtwork: { backgroundColor: '#1DB954' },
  smallArtworkText: { color: '#FFFFFF', fontWeight: '900' },
  songTextWrap: { flex: 1, marginHorizontal: 12 },
  songTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  songArtist: { color: '#A7A7A7', fontSize: 12, marginTop: 3 },
  selectedText: { color: '#1DB954' },
  playNextButton: {
    height: 34, borderRadius: 17, overflow: 'hidden', justifyContent: 'center',
    paddingHorizontal: 10, backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)',
  },
  playNextText: { color: '#1DB954', fontSize: 11, fontWeight: '800' },
  jumpButton: {
    height: 34, minWidth: 48, borderRadius: 17, marginHorizontal: 4,
    backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center',
  },
  jumpText: { color: 'rgba(255,255,255,0.82)', fontSize: 11, fontWeight: '800' },
  manualSearchToggleRow: {
    height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  manualSearchHint: { color: 'rgba(255,255,255,0.48)', fontSize: 11 },
  searchLyricsButton: {
    height: 30, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(29,185,84,0.55)',
    paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center',
  },
  searchLyricsButtonText: { color: '#1DB954', fontSize: 11, fontWeight: '800' },
  manualSearchPanel: {
    height: 290, borderRadius: 20, overflow: 'hidden', padding: 10, marginBottom: 10,
    backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  lyricSearchHeader: { height: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  lyricSearchBackButton: { height: 30, paddingHorizontal: 8, justifyContent: 'center' },
  lyricSearchBackText: { color: '#1DB954', fontSize: 12, fontWeight: '800' },
  lyricSearchTitle: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  manualSearchRow: { flexDirection: 'row', alignItems: 'center' },
  manualSearchInput: {
    flex: 1, height: 38, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.08)',
    color: '#FFFFFF', paddingHorizontal: 11, fontSize: 12,
  },
  manualSearchSubmit: {
    height: 38, minWidth: 64, borderRadius: 12, marginLeft: 7,
    backgroundColor: '#1DB954', alignItems: 'center', justifyContent: 'center',
  },
  manualSearchDisabled: { opacity: 0.45 },
  manualSearchSubmitText: { color: '#090A0D', fontSize: 12, fontWeight: '900' },
  manualResultsList: { flex: 1, marginTop: 4 },
  manualResultsContent: { paddingBottom: 18 },
  pasteLyricsSection: { marginTop: 10 },
  pasteLyricsTitle: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', marginBottom: 6 },
  pasteLyricsInput: {
    height: 92, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8,
    backgroundColor: 'rgba(255,255,255,0.08)', color: '#FFFFFF', fontSize: 12,
  },
  savePastedButton: {
    height: 36, borderRadius: 18, marginTop: 8, alignSelf: 'flex-end',
    paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1DB954',
  },
  savePastedText: { color: '#090A0D', fontSize: 12, fontWeight: '900' },
  manualResultRow: {
    minHeight: 48, marginTop: 7, borderRadius: 12, paddingHorizontal: 10,
    flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.05)',
  },
  manualResultTextWrap: { flex: 1, marginRight: 8 },
  manualResultTitle: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  manualResultArtist: { color: 'rgba(255,255,255,0.52)', fontSize: 10, marginTop: 2 },
  syncBadge: { borderRadius: 10, backgroundColor: 'rgba(29,185,84,0.16)', paddingHorizontal: 7, paddingVertical: 4 },
  plainBadge: { backgroundColor: 'rgba(255,255,255,0.10)' },
  syncBadgeText: { color: '#1DB954', fontSize: 9, fontWeight: '900' },
  menuButton: {
    height: 36, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8,
    borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.06)',
  },
  menuIcon: { color: '#FFFFFF', fontSize: 16, marginRight: 5 },
  menuText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  topBadgeWrap: { alignItems: 'flex-end', marginLeft: 8 },
  cacheBadge: {
    height: 20, borderRadius: 10, paddingHorizontal: 7, marginBottom: 5,
    alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(29,185,84,0.14)',
  },
  cacheBadgeText: { color: '#1DB954', fontSize: 9, fontWeight: '900' },
  drawerRoot: { flex: 1, flexDirection: 'row' },
  drawerBackdrop: {
    position: 'absolute', top: 0, bottom: 0, left: 0, right: 0,
    backgroundColor: 'rgba(0,0,0,0.48)',
  },
  drawer: {
    height: '100%', backgroundColor: '#121318', borderRightWidth: 1,
    borderRightColor: 'rgba(255,255,255,0.12)', paddingHorizontal: 12,
  },
  drawerHeader: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  drawerTitle: { color: '#FFFFFF', fontSize: 20, fontWeight: '900' },
  drawerClose: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  drawerCloseText: { color: '#FFFFFF', fontSize: 22, lineHeight: 24 },
  trackSearchInput: {
    height: 42, borderRadius: 12, marginBottom: 8, paddingHorizontal: 12,
    backgroundColor: 'rgba(255,255,255,0.08)', color: '#FFFFFF', fontSize: 13,
  },
  phoneScanRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  phoneScanButton: {
    height: 30, borderRadius: 15, paddingHorizontal: 10,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(29,185,84,0.14)', borderWidth: 1,
    borderColor: 'rgba(29,185,84,0.45)',
  },
  phoneScanText: { color: '#1DB954', fontSize: 10, fontWeight: '800' },
  phoneScanStatus: { color: 'rgba(255,255,255,0.48)', fontSize: 10, marginLeft: 8 },
  sortPillsRow: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10,
  },
  sortPill: {
    height: 28, borderRadius: 14, paddingHorizontal: 8,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
  },
  sortPillActive: {
    backgroundColor: 'rgba(29,185,84,0.16)', borderColor: 'rgba(29,185,84,0.55)',
  },
  sortPillText: { color: 'rgba(255,255,255,0.62)', fontSize: 10, fontWeight: '700' },
  sortPillTextActive: { color: '#1DB954' },
  artistFilterPill: {
    alignSelf: 'flex-start', height: 28, borderRadius: 14, paddingHorizontal: 10,
    marginBottom: 10, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(29,185,84,0.12)', borderWidth: 1,
    borderColor: 'rgba(29,185,84,0.45)',
  },
  artistFilterText: { color: '#1DB954', fontSize: 10, fontWeight: '800' },
  metaModalBackdrop: {
    flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24,
    backgroundColor: 'rgba(0,0,0,0.62)',
  },
  metaModalCard: {
    width: '100%', maxWidth: 420, borderRadius: 22, overflow: 'hidden', padding: 16,
    backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  metaModalTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '900', marginBottom: 12 },
  metaInput: {
    height: 44, borderRadius: 12, marginBottom: 9, paddingHorizontal: 12,
    backgroundColor: 'rgba(255,255,255,0.08)', color: '#FFFFFF', fontSize: 13,
  },
  metaModalActions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 4 },
  metaCancelButton: {
    height: 38, borderRadius: 19, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center',
  },
  metaCancelText: { color: 'rgba(255,255,255,0.72)', fontSize: 12, fontWeight: '800' },
  metaSaveButton: {
    height: 38, borderRadius: 19, paddingHorizontal: 18, marginLeft: 6,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#1DB954',
  },
  metaSaveText: { color: '#090A0D', fontSize: 12, fontWeight: '900' },
  trackListContent: { paddingBottom: 16 },
  drawerEmpty: { color: 'rgba(255,255,255,0.50)', textAlign: 'center', marginTop: 24, fontSize: 13 },
});
