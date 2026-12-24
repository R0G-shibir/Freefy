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
  BackHandler,
  Linking,
  ScrollView,
} from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';
import { BlurView } from 'expo-blur';
import * as MediaLibrary from 'expo-media-library/legacy';

const LYRIC_DIRECTORY = new Directory(Paths.document, 'lyrics');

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

function AnimatedLyricLine({ text, active, past, upcoming, onPress }) {
  const activeOpacity = useRef(new Animated.Value(active ? 1 : past ? 0.28 : upcoming ? 0.62 : 0.45)).current;
  const pressOpacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.timing(activeOpacity, {
      toValue: active ? 1 : past ? 0.28 : upcoming ? 0.62 : 0.45,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [active, past, upcoming, activeOpacity]);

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
      style={styles.lyricPressable}
    >
      <Animated.View style={[styles.lyricRowInner, { opacity: pressOpacity }]}>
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
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [trackQuery, setTrackQuery] = useState('');
  const [trackSort, setTrackSort] = useState('Default');
  const [favoriteTracks, setFavoriteTracks] = useState({});
  const [shuffleEnabled, setShuffleEnabled] = useState(false);
  const [repeatMode, setRepeatMode] = useState('Off');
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
  const insets = useSafeAreaInsets();
  const lyricsRef = useRef(null);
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
      let permission = await MediaLibrary.getPermissionsAsync(false, ['audio']);
      if (!permission.granted && permission.canAskAgain) {
        permission = await MediaLibrary.requestPermissionsAsync(false, ['audio']);
      }
      if (!permission.granted) {
        console.warn('Phone audio permission was not granted:', {
          status: permission.status,
          canAskAgain: permission.canAskAgain,
        });
        setPhoneScanStatus(permission.canAskAgain ? 'Permission needed' : 'Blocked in Settings');
        return;
      }

      const found = new Map();
      let after = undefined;
      let hasNextPage = true;
      let pageNumber = 0;
      while (hasNextPage) {
        let page;
        try {
          page = await MediaLibrary.getAssetsAsync({
            first: 250,
            after,
            mediaType: MediaLibrary.MediaType.audio,
            sortBy: [MediaLibrary.SortBy.modificationTime],
          });
        } catch (error) {
          console.warn(`Phone audio query failed on page ${pageNumber + 1}:`, error);
          throw error;
        }
        pageNumber += 1;

        for (const asset of page.assets) {
          const uri = asset.uri;
          if (!uri) {
            console.warn(`Phone audio "${asset.filename}" has no playable URI.`);
            continue;
          }
          const title = cleanPhoneTrackName(asset.filename);
          found.set(asset.id, {
            id: asset.id,
            title,
            artist: 'Phone storage',
            query: title,
            uri,
            modifiedAt: asset.modificationTime || 0,
            addedAt: asset.creationTime || 0,
            phoneAsset: true,
          });
        }

        hasNextPage = page.hasNextPage;
        if (hasNextPage && (!page.endCursor || page.endCursor === after)) {
          throw new Error(`Phone audio query returned no advancing cursor on page ${pageNumber}.`);
        }
        after = hasNextPage ? page.endCursor : undefined;
      }

      const unique = [...found.values()];
      setPhoneTracks(unique);
      setPhoneScanStatus(unique.length ? `${unique.length} found` : 'No audio found');
    } catch (error) {
      console.warn('Phone audio scan failed:', error);
      const message = error instanceof Error ? error.message : String(error);
      setPhoneScanStatus(`Scan failed: ${message.slice(0, 80) || 'Unknown error'}`);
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
      player.replace(currentSong.uri);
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
    if (!allTracks.length) return;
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
        if (shuffleEnabled && allTracks.length > 1) {
          const candidates = allTracks.filter((track) => track.id !== active.id);
          nextTrack = candidates[Math.floor(Math.random() * candidates.length)];
        } else {
          nextTrack = allTracks[(index + 1) % allTracks.length];
        }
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
        if (repeatMode === 'One') {
          player.seekTo(0);
          player.play();
        } else if (
          repeatMode === 'Off'
          && playNextQueueRef.current.length === 0
          && !shuffleEnabled
          && allTracks.findIndex((track) => track.id === currentSongRef.current?.id) === allTracks.length - 1
        ) {
          player.pause();
          player.seekTo(0);
        } else {
          advanceRef.current?.();
        }
      } else if (!finished) {
        finishHandledRef.current = false;
      }
    });
    return () => subscription?.remove?.();
  }, [allTracks, player, repeatMode, shuffleEnabled]);

  const playPreviousTrack = () => {
    if (!allTracks.length) return;
    if (!currentSong) {
      handleSelectSong(allTracks[0]);
      return;
    }
    const index = allTracks.findIndex((track) => track.id === currentSong.id);
    handleSelectSong(allTracks[(index - 1 + allTracks.length) % allTracks.length]);
  };

  const togglePlayback = () => {
    if (!currentSong) {
      if (allTracks.length) handleSelectSong(allTracks[0]);
      return;
    }
    if (status?.playing) {
      player.pause();
    } else {
      recordTrackPlayed(currentSong);
      lastRecordedPlayRef.current = currentSong.id;
      player.play();
    }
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
  };

  const closeTracks = () => {
    setTracksOpen(false);
  };

  const cycleRepeatMode = () => {
    setRepeatMode((mode) => (mode === 'Off' ? 'All' : mode === 'All' ? 'One' : 'Off'));
  };

  const toggleFavorite = () => {
    if (!currentSong) return;
    setFavoriteTracks((favorites) => ({
      ...favorites,
      [currentSong.id]: !favorites[currentSong.id],
    }));
  };

  const progressWidth = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  return (
    <View style={styles.container}>
      <View style={styles.ambientGradient} pointerEvents="none">
        {[
          'rgba(29,185,84,0.13)',
          'rgba(29,185,84,0.10)',
          'rgba(29,185,84,0.07)',
          'rgba(29,185,84,0.045)',
          'rgba(29,185,84,0.025)',
          'rgba(29,185,84,0.012)',
          'rgba(29,185,84,0)',
        ].map((color, index) => (
          <View
            key={color}
            style={[styles.ambientGradientBand, { top: index * 34, backgroundColor: color }]}
          />
        ))}
      </View>

      <SafeAreaView
        edges={['top', 'bottom']}
        style={[
          styles.safeArea,
          { paddingBottom: Math.max(insets.bottom, 8) },
        ]}
      >
        <View style={styles.headerRow}>
          <TouchableOpacity
            style={styles.headerIconButton}
            onPress={openTracks}
            activeOpacity={0.75}
            accessibilityLabel="Open Your Library"
          >
            <Text style={styles.chevronIcon}>⌄</Text>
          </TouchableOpacity>

          <View style={styles.headerTrackLabel}>
            <Text style={styles.headerEyebrow}>PLAYING FROM PHONE STORAGE</Text>
            <Text style={styles.headerTrackTitle}>Local Tracks</Text>
          </View>

          <TouchableOpacity
            style={styles.headerIconButton}
            onPress={() => setOptionsOpen(true)}
            activeOpacity={0.75}
            accessibilityLabel="Track options"
          >
            <Text style={styles.moreIcon}>···</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.playerCard}>
            <View style={styles.nowPlayingRow}>
              <TouchableOpacity
                style={styles.trackArtwork}
                onPress={openTrackMetaEditor}
                activeOpacity={0.8}
                accessibilityLabel="Edit track metadata"
              >
                <Text style={styles.artworkText}>♫</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.trackTextWrap}
                onPress={openTrackMetaEditor}
                activeOpacity={0.75}
                accessibilityLabel="Edit track metadata"
              >
                <Text style={styles.nowTitle} numberOfLines={1}>
                  {currentSong ? getDisplayTrack(currentSong).title : 'Choose a track'}
                </Text>
                <Text style={styles.nowArtist} numberOfLines={1}>
                  {currentSong ? getDisplayTrack(currentSong).artist : 'Open Your Library'}
                </Text>
                <Text style={styles.nowAlbum} numberOfLines={1}>
                  {currentSong ? albumName || currentSong.albumName || 'Phone storage' : 'Local music library'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.favoriteButton}
                onPress={toggleFavorite}
                activeOpacity={0.75}
                accessibilityLabel={currentSong && favoriteTracks[currentSong.id] ? 'Remove favorite' : 'Add favorite'}
              >
                <Text style={[
                  styles.favoriteIcon,
                  currentSong && favoriteTracks[currentSong.id] && styles.favoriteIconActive,
                ]}>
                  {currentSong && favoriteTracks[currentSong.id] ? '♥' : '♡'}
                </Text>
              </TouchableOpacity>
            </View>

              <View style={styles.lyricsBox}>
                <View style={styles.lyricsHeader}>
                  <Text style={styles.lyricsHeading}>LYRICS</Text>
                  <TouchableOpacity style={styles.lyricsSearchPill} onPress={openLyricSearch}>
                    <Text style={styles.lyricsSearchPillText}>Search Lyrics</Text>
                  </TouchableOpacity>
                </View>
                {loadingLyrics ? (
                  <ActivityIndicator color="#FFFFFF" />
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
                    {lyricError || 'Lyrics will appear here'}
                  </Text>
                )}
              </View>

              <View style={styles.bottomControls}>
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
                    <Animated.View style={[styles.progressFill, { width: progressWidth }]}>
                      <View style={styles.progressThumb} />
                    </Animated.View>
                  </View>
                  <View style={styles.timeRow}>
                    <Text style={styles.timeText}>{formatTime(currentTime)}</Text>
                    <Text style={styles.timeText}>{formatTime(duration)}</Text>
                  </View>
                </View>

                <View style={styles.transportRow}>
                  <TouchableOpacity
                    style={[styles.transportUtilityButton, shuffleEnabled && styles.transportUtilityActive]}
                    onPress={() => setShuffleEnabled((enabled) => !enabled)}
                    accessibilityLabel={shuffleEnabled ? 'Turn shuffle off' : 'Turn shuffle on'}
                  >
                    <Text style={styles.transportUtilityText}>⤨</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.transportSideButton} onPress={playPreviousTrack} accessibilityLabel="Previous track">
                    <Text style={styles.transportSideText}>|◀</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.playButton}
                    onPress={togglePlayback}
                    activeOpacity={0.85}
                    accessibilityLabel={status?.playing ? 'Pause' : 'Play'}
                  >
                    <Text style={styles.playButtonText}>{status?.playing ? 'Ⅱ' : '▶'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.transportSideButton} onPress={playNextTrack} accessibilityLabel="Next track">
                    <Text style={styles.transportSideText}>▶|</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.transportUtilityButton, repeatMode !== 'Off' && styles.transportUtilityActive]}
                    onPress={cycleRepeatMode}
                    accessibilityLabel={`Repeat ${repeatMode.toLowerCase()}`}
                  >
                    <Text style={styles.transportUtilityText}>{repeatMode === 'One' ? '↻¹' : '↻'}</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.bottomActionStrip}>
                  <View style={styles.offlineStatus}>
                    <Text style={styles.offlineCheck}>✓</Text>
                    <Text style={styles.offlineStatusText}>{lyricSource || 'Ready'}</Text>
                  </View>
                  <View style={styles.bottomActionButtons}>
                    <TouchableOpacity style={styles.bottomActionButton} onPress={openLyricSearch}>
                      <Text style={styles.bottomActionText}>⌕  Lyrics</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.bottomActionButton} onPress={openTracks}>
                      <Text style={styles.bottomActionText}>☷  {playNextQueue.length}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
        </View>
      </SafeAreaView>

      <Modal visible={tracksOpen} animationType="slide" onRequestClose={closeTracks}>
        <SafeAreaView style={styles.libraryScreen} edges={['top', 'bottom']}>
          <View style={styles.libraryContent}>
            <View style={styles.drawerHeader}>
              <View style={styles.libraryTitleGroup}>
                <View style={styles.libraryAvatar}><Text style={styles.libraryAvatarText}>F</Text></View>
                <Text style={styles.drawerTitle}>Your Library</Text>
              </View>
              <TouchableOpacity style={styles.drawerClose} onPress={closeTracks} accessibilityLabel="Back to Now Playing">
                <Text style={styles.drawerCloseText}>⌃</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.librarySearchBox}>
              <Text style={styles.searchIcon}>⌕</Text>
              <TextInput
                value={trackQuery}
                onChangeText={setTrackQuery}
                placeholder="Search in local tracks"
                placeholderTextColor="#B3B3B3"
                style={styles.trackSearchInput}
                returnKeyType="search"
              />
            </View>

            <View style={styles.phoneScanRow}>
              <TouchableOpacity style={styles.phoneScanButton} onPress={scanPhoneAudio}>
                <Text style={styles.phoneScanText}>Scan Phone Audio</Text>
              </TouchableOpacity>
              {phoneScanStatus ? (
                <Text style={[
                  styles.phoneScanStatus,
                  phoneScanStatus === 'Blocked in Settings' && styles.phoneScanBlocked,
                ]} numberOfLines={2}>
                  {phoneScanStatus}
                </Text>
              ) : null}
              {phoneScanStatus === 'Blocked in Settings' ? (
                <TouchableOpacity
                  style={styles.openSettingsButton}
                  onPress={() => Linking.openSettings().catch((error) => {
                    console.warn('Could not open app settings:', error);
                  })}
                >
                  <Text style={styles.openSettingsText}>Open Settings</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.sortPillsScroll}
              contentContainerStyle={styles.sortPillsRow}
            >
              {['All', 'Last Played', 'Last Modified', 'Newest', 'Artist'].map((sort) => {
                const value = sort === 'All' ? 'Default' : sort;
                const selected = trackSort === value;
                return (
                  <TouchableOpacity
                    key={sort}
                    style={[styles.sortPill, selected && styles.sortPillActive]}
                    onPress={() => setTrackSort(value)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.sortPillText, selected && styles.sortPillTextActive]}>
                      {sort}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {artistFilter ? (
              <TouchableOpacity
                style={styles.artistFilterPill}
                onPress={() => setArtistFilter('')}
                activeOpacity={0.75}
              >
                <Text style={styles.artistFilterText}>Artist: {artistFilter}  ×</Text>
              </TouchableOpacity>
            ) : null}

            <FlatList
              style={styles.libraryTrackList}
              data={filteredTracks}
              keyExtractor={(track) => track.id}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.trackListContent}
              renderItem={({ item }) => {
                const isSelected = currentSong?.id === item.id;
                const displayTrack = getDisplayTrack(item);
                const playTrack = () => {
                  handleSelectSong(item);
                  closeTracks();
                };
                return (
                  <View style={[styles.songRow, isSelected && styles.selectedSongRow]}>
                    <TouchableOpacity style={styles.smallArtwork} onPress={playTrack} activeOpacity={0.8}>
                      <Text style={styles.smallArtworkText}>♫</Text>
                    </TouchableOpacity>
                    <View style={styles.songTextWrap}>
                      <TouchableOpacity
                        activeOpacity={0.75}
                        onPress={playTrack}
                      >
                        <Text style={[styles.songTitle, isSelected && styles.selectedText]} numberOfLines={1}>
                          {displayTrack.title}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => setArtistFilter(displayTrack.artist)}
                        hitSlop={{ top: 5, bottom: 5, left: 2, right: 2 }}
                      >
                        <Text style={styles.songArtist} numberOfLines={1}>{displayTrack.artist}</Text>
                      </TouchableOpacity>
                    </View>
                    <TouchableOpacity
                      style={styles.queueTrackButton}
                      onPress={() => addToPlayNext(item)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityLabel={`Add ${displayTrack.title} to queue`}
                    >
                      <Text style={styles.queueTrackText}>+</Text>
                    </TouchableOpacity>
                  </View>
                );
              }}
              ListEmptyComponent={(
                <Text style={styles.drawerEmpty}>No matching tracks</Text>
              )}
            />
            <View style={styles.miniPlayer}>
              <View style={styles.miniPlayerTopRow}>
                <TouchableOpacity
                  style={styles.miniPlayerMain}
                  onPress={closeTracks}
                  activeOpacity={0.8}
                >
                  <View style={styles.miniArtwork}><Text style={styles.miniArtworkText}>♫</Text></View>
                  <View style={styles.miniTextWrap}>
                    <Text style={styles.miniTitle} numberOfLines={1}>
                      {currentSong ? getDisplayTrack(currentSong).title : 'Nothing playing'}
                    </Text>
                    <Text style={styles.miniArtist} numberOfLines={1}>
                      {currentSong ? getDisplayTrack(currentSong).artist : 'Scan your phone audio'}
                    </Text>
                  </View>
                </TouchableOpacity>
                <TouchableOpacity style={styles.miniPlayButton} onPress={togglePlayback} accessibilityLabel={status?.playing ? 'Pause' : 'Play'}>
                  <Text style={styles.miniPlayText}>{status?.playing ? 'Ⅱ' : '▶'}</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.miniProgressTrack}>
                <Animated.View style={[styles.miniProgressFill, { width: progressWidth }]} />
              </View>
            </View>
          </View>
        </SafeAreaView>
      </Modal>

      <Modal
        visible={searchLyricsOpen}
        animationType="slide"
        onRequestClose={closeLyricSearch}
      >
        <SafeAreaView style={styles.lyricsSearchScreen} edges={['top', 'bottom']}>
          <View style={styles.lyricsSearchHeader}>
            <TouchableOpacity style={styles.lyricsBackButton} onPress={closeLyricSearch}>
              <Text style={styles.lyricsBackText}>‹  Back</Text>
            </TouchableOpacity>
            <Text style={styles.lyricsSearchTitle}>Search Lyrics</Text>
            <View style={styles.lyricsHeaderSpacer} />
          </View>

          <View style={styles.lyricsSearchInputRow}>
            <TextInput
              value={manualQuery}
              onChangeText={setManualQuery}
              onSubmitEditing={searchLyricsManually}
              placeholder="Song title — artist"
              placeholderTextColor="#B3B3B3"
              returnKeyType="search"
              style={styles.lyricsSearchInput}
            />
            <TouchableOpacity
              style={[styles.manualSearchSubmit, (!manualQuery.trim() || searchingLyrics) && styles.manualSearchDisabled]}
              onPress={searchLyricsManually}
              disabled={!manualQuery.trim() || searchingLyrics}
            >
              {searchingLyrics
                ? <ActivityIndicator size="small" color="#121212" />
                : <Text style={styles.manualSearchSubmitText}>Search</Text>}
            </TouchableOpacity>
          </View>

          <FlatList
            data={manualResults}
            keyExtractor={(match, resultIndex) => `lyric-result-${match.id || resultIndex}-${resultIndex}`}
            style={styles.lyricsSearchResults}
            contentContainerStyle={styles.manualResultsContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={(
              <Text style={styles.lyricsResultsHeading}>LRCLIB MATCHES</Text>
            )}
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
            ListEmptyComponent={lyricError ? (
              <Text style={[styles.lyricErrorText, styles.searchEmptyMessage]}>{lyricError}</Text>
            ) : null}
            ListFooterComponent={(
              <View style={styles.pasteLyricsSection}>
                <View style={styles.pasteLyricsDivider} />
                <Text style={styles.pasteLyricsTitle}>Paste Lyrics (LRC or Plain)</Text>
                <TextInput
                  value={pastedLyrics}
                  onChangeText={setPastedLyrics}
                  placeholder="[00:12.00] Paste synced or plain lyrics here..."
                  placeholderTextColor="#777777"
                  multiline
                  textAlignVertical="top"
                  style={styles.pasteLyricsInput}
                />
                <TouchableOpacity
                  style={[styles.savePastedButton, !pastedLyrics.trim() && styles.manualSearchDisabled]}
                  onPress={savePastedLyrics}
                  disabled={!pastedLyrics.trim()}
                >
                  <Text style={styles.savePastedText}>Save Offline</Text>
                </TouchableOpacity>
              </View>
            )}
          />
        </SafeAreaView>
      </Modal>

      <Modal
        visible={optionsOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setOptionsOpen(false)}
      >
        <View style={styles.optionsBackdrop}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setOptionsOpen(false)}
            accessibilityLabel="Close track options"
          />
          <View style={[styles.optionsSheet, { paddingBottom: Math.max(insets.bottom, 20) }]}>
            <View style={styles.sheetHandle} />
            <Text style={styles.optionsTrackTitle} numberOfLines={1}>
              {currentSong ? getDisplayTrack(currentSong).title : 'Local Tracks'}
            </Text>
            <Text style={styles.optionsTrackArtist} numberOfLines={1}>
              {currentSong ? getDisplayTrack(currentSong).artist : 'Phone storage'}
            </Text>
            <TouchableOpacity
              style={styles.optionsAction}
              onPress={() => {
                setOptionsOpen(false);
                openLyricSearch();
              }}
            >
              <Text style={styles.optionsActionIcon}>⌕</Text>
              <Text style={styles.optionsActionText}>Search Lyrics</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.optionsAction}
              onPress={() => {
                setOptionsOpen(false);
                openTrackMetaEditor();
              }}
            >
              <Text style={styles.optionsActionIcon}>✎</Text>
              <Text style={styles.optionsActionText}>Edit Track Metadata</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetCancelButton} onPress={() => setOptionsOpen(false)}>
              <Text style={styles.sheetCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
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
  safeArea: { flex: 1, paddingHorizontal: 20, zIndex: 1 },
  container: { flex: 1, backgroundColor: '#121212' },
  ambientGradient: { position: 'absolute', top: 0, left: 0, right: 0, height: 270 },
  ambientGradientBand: { position: 'absolute', left: 0, right: 0, height: 56 },
  headerRow: {
    height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginTop: 2, marginBottom: 7,
  },
  headerIconButton: {
    width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center',
  },
  chevronIcon: { color: '#FFFFFF', fontSize: 28, lineHeight: 32 },
  moreIcon: { color: '#FFFFFF', fontSize: 25, lineHeight: 28, fontWeight: '800' },
  headerTrackLabel: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  headerEyebrow: {
    color: 'rgba(255,255,255,0.70)', fontSize: 9, fontWeight: '800', letterSpacing: 1.1,
  },
  headerTrackTitle: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', marginTop: 2 },
  statusPill: {
    flexDirection: 'row', alignItems: 'center', height: 32, paddingHorizontal: 10,
    borderRadius: 16, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)',
  },
  statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#1DB954', marginRight: 7 },
  statusText: { color: 'rgba(255,255,255,0.82)', fontSize: 11, fontWeight: '700' },
  playerCard: {
    flex: 1, minHeight: 0, backgroundColor: 'transparent', overflow: 'hidden',
  },
  nowPlayingRow: { flexDirection: 'row', alignItems: 'center', height: 70, flexShrink: 0 },
  trackArtwork: {
    width: 56, height: 56, borderRadius: 8, overflow: 'hidden',
    backgroundColor: '#282828', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center', justifyContent: 'center',
  },
  artworkText: { color: '#FFFFFF', fontSize: 25, fontWeight: '900' },
  trackTextWrap: { flex: 1, minWidth: 0, marginLeft: 12 },
  nowTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  nowArtist: { color: '#B3B3B3', fontSize: 12, fontWeight: '600', marginTop: 2 },
  nowAlbum: { color: 'rgba(255,255,255,0.48)', fontSize: 10, marginTop: 1 },
  favoriteButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  favoriteIcon: { color: '#B3B3B3', fontSize: 25 },
  favoriteIconActive: { color: '#1DB954' },
  lyricsBox: {
    flex: 1, minHeight: 120, borderRadius: 16, overflow: 'hidden',
    paddingHorizontal: 15, paddingTop: 13, paddingBottom: 4,
    backgroundColor: '#1e3a2f', marginTop: 5, marginBottom: 8,
  },
  lyricsHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 4, flexShrink: 0,
  },
  lyricsHeading: { color: 'rgba(255,255,255,0.86)', fontSize: 11, fontWeight: '900', letterSpacing: 1.2 },
  lyricsSearchPill: {
    height: 25, borderRadius: 13, paddingHorizontal: 10,
    alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.25)',
  },
  lyricsSearchPillText: { color: '#FFFFFF', fontSize: 9, fontWeight: '800', letterSpacing: 0.3 },
  lyricsList: { flex: 1, width: '100%' },
  lyricsContent: { flexGrow: 1, justifyContent: 'center', paddingVertical: 48 },
  bottomControls: { flexShrink: 0 },
  progressWrap: { marginTop: 2, paddingVertical: 4 },
  progressTrack: {
    height: 4, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.22)',
    justifyContent: 'center', overflow: 'visible',
  },
  progressFill: {
    height: 4, borderRadius: 3, backgroundColor: '#FFFFFF',
    alignItems: 'flex-end', justifyContent: 'center',
  },
  progressThumb: {
    position: 'absolute', right: -6, top: -4, width: 12, height: 12, borderRadius: 6,
    backgroundColor: '#FFFFFF', shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 4,
    elevation: 3,
  },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 7 },
  timeText: { color: '#B3B3B3', fontSize: 10, fontWeight: '500' },
  transportRow: {
    height: 76, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  transportUtilityButton: {
    width: 34, height: 42, alignItems: 'center', justifyContent: 'center',
  },
  transportUtilityText: { color: '#B3B3B3', fontSize: 21, fontWeight: '700' },
  transportUtilityActive: { opacity: 1 },
  transportSideButton: {
    width: 44, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
  },
  transportSideText: { color: '#FFFFFF', fontSize: 19, fontWeight: '800' },
  playButton: {
    width: 62, height: 62, borderRadius: 31,
    backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center',
  },
  playButtonDisabled: { opacity: 0.65 },
  playButtonText: { color: '#121212', fontSize: 20, fontWeight: '900' },
  bottomActionStrip: {
    minHeight: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  offlineStatus: { flexDirection: 'row', alignItems: 'center' },
  offlineCheck: { color: '#1DB954', fontSize: 13, fontWeight: '900', marginRight: 5 },
  offlineStatusText: { color: '#1DB954', fontSize: 10, fontWeight: '800' },
  bottomActionButtons: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  bottomActionButton: { minHeight: 30, justifyContent: 'center' },
  bottomActionText: { color: '#B3B3B3', fontSize: 10, fontWeight: '700' },
  trackListContent: { paddingBottom: 16 },
  lyricPressable: { width: '100%' },
  lyricRowInner: { width: '100%', minHeight: 32, alignItems: 'center', justifyContent: 'center' },
  lyricLine: {
    flex: 1, flexShrink: 1, maxWidth: '100%',
    color: 'rgba(255,255,255,0.67)', fontSize: 15, lineHeight: 24,
    marginVertical: 6, textAlign: 'center', fontWeight: '600',
  },
  activeLyricLine: {
    color: '#FFFFFF', fontSize: 18, lineHeight: 27, fontWeight: '900',
  },
  mutedText: { color: 'rgba(255,255,255,0.56)', fontSize: 13, textAlign: 'center' },
  lyricErrorText: { color: '#FF9F68', fontSize: 12, lineHeight: 20 },
  emptyPlayer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', marginBottom: 6 },
  sectionTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', marginBottom: 10 },
  songRow: {
    minHeight: 62, flexDirection: 'row', alignItems: 'center', backgroundColor: '#181818',
    borderRadius: 6, marginBottom: 2, paddingHorizontal: 8,
  },
  selectedSongRow: { backgroundColor: '#282828' },
  smallArtwork: {
    width: 44, height: 44, borderRadius: 4, backgroundColor: '#282828',
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  selectedArtwork: { backgroundColor: '#1DB954' },
  smallArtworkText: { color: '#FFFFFF', fontSize: 20, fontWeight: '900' },
  songTextWrap: { flex: 1, minWidth: 0, marginHorizontal: 10 },
  songTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  songArtist: { color: '#B3B3B3', fontSize: 11, marginTop: 4 },
  selectedText: { color: '#1DB954' },
  queueTrackButton: {
    width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center',
  },
  queueTrackText: { color: '#FFFFFF', fontSize: 28, fontWeight: '400' },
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
  manualSearchSubmitText: { color: '#121212', fontSize: 12, fontWeight: '900' },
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
  savePastedText: { color: '#121212', fontSize: 12, fontWeight: '900' },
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
  libraryScreen: { flex: 1, backgroundColor: '#121212' },
  libraryContent: { flex: 1, paddingHorizontal: 16, paddingTop: 5, paddingBottom: 8 },
  drawerHeader: {
    height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 8,
  },
  libraryTitleGroup: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  libraryAvatar: {
    width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#1DB954',
  },
  libraryAvatarText: { color: '#121212', fontSize: 12, fontWeight: '900' },
  drawerTitle: { color: '#FFFFFF', fontSize: 22, fontWeight: '900', letterSpacing: -0.4 },
  drawerClose: {
    width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#282828',
  },
  drawerCloseText: { color: '#FFFFFF', fontSize: 20, lineHeight: 23 },
  librarySearchBox: {
    height: 40, borderRadius: 8, marginBottom: 10, paddingHorizontal: 10,
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#282828',
  },
  searchIcon: { color: '#B3B3B3', fontSize: 22, marginRight: 7 },
  trackSearchInput: {
    flex: 1, height: 40, padding: 0, color: '#FFFFFF', fontSize: 12,
  },
  phoneScanRow: {
    minHeight: 34, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
    gap: 7, marginBottom: 8,
  },
  phoneScanButton: {
    height: 28, borderRadius: 14, paddingHorizontal: 12,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#1DB954',
  },
  phoneScanText: { color: '#121212', fontSize: 10, fontWeight: '900' },
  phoneScanStatus: { color: '#B3B3B3', fontSize: 10, flexShrink: 1 },
  phoneScanBlocked: { color: '#FF9F68' },
  openSettingsButton: {
    height: 27, borderRadius: 14, paddingHorizontal: 10, justifyContent: 'center',
    backgroundColor: 'rgba(255,159,104,0.14)', borderWidth: 1, borderColor: 'rgba(255,159,104,0.55)',
  },
  openSettingsText: { color: '#FF9F68', fontSize: 10, fontWeight: '800' },
  sortPillsScroll: { flexGrow: 0, marginHorizontal: -16, marginBottom: 8 },
  sortPillsRow: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16,
  },
  sortPill: {
    height: 29, borderRadius: 15, paddingHorizontal: 13,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#282828',
  },
  sortPillActive: { backgroundColor: '#FFFFFF' },
  sortPillText: { color: '#FFFFFF', fontSize: 10, fontWeight: '600' },
  sortPillTextActive: { color: '#121212' },
  artistFilterPill: {
    alignSelf: 'flex-start', height: 28, borderRadius: 14, paddingHorizontal: 10,
    marginBottom: 7, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(29,185,84,0.15)',
  },
  artistFilterText: { color: '#1DB954', fontSize: 10, fontWeight: '800' },
  libraryTrackList: { flex: 1 },
  miniPlayer: {
    height: 60, flexShrink: 0, justifyContent: 'center', paddingHorizontal: 8, marginTop: 7,
    borderRadius: 8, backgroundColor: '#282828', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)', overflow: 'hidden',
  },
  miniPlayerTopRow: { flexDirection: 'row', alignItems: 'center', height: 56 },
  miniPlayerMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' },
  miniArtwork: {
    width: 40, height: 40, borderRadius: 5, marginRight: 9,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#143320',
  },
  miniArtworkText: { color: '#FFFFFF', fontSize: 19, fontWeight: '900' },
  miniTextWrap: { flex: 1, minWidth: 0 },
  miniTitle: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  miniArtist: { color: '#B3B3B3', fontSize: 10, marginTop: 3 },
  miniPlayButton: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  miniPlayText: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  miniProgressTrack: {
    position: 'absolute', bottom: 0, left: 8, right: 8, height: 2,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  miniProgressFill: { height: 2, backgroundColor: '#FFFFFF' },
  lyricsSearchScreen: { flex: 1, backgroundColor: '#121212', paddingHorizontal: 16, paddingTop: 8 },
  lyricsSearchHeader: {
    height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 8,
  },
  lyricsBackButton: { width: 72, height: 38, justifyContent: 'center' },
  lyricsBackText: { color: '#B3B3B3', fontSize: 12, fontWeight: '800' },
  lyricsSearchTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  lyricsHeaderSpacer: { width: 72 },
  lyricsSearchInputRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  lyricsSearchInput: {
    flex: 1, height: 42, borderRadius: 8, paddingHorizontal: 12,
    backgroundColor: '#282828', color: '#FFFFFF', fontSize: 12,
  },
  lyricsSearchResults: { flex: 1 },
  lyricsResultsHeading: {
    color: '#B3B3B3', fontSize: 10, fontWeight: '800', letterSpacing: 1.1,
    marginBottom: 8, marginTop: 2,
  },
  searchEmptyMessage: { marginTop: 10 },
  pasteLyricsDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.10)', marginBottom: 14 },
  optionsBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.70)' },
  optionsSheet: {
    paddingHorizontal: 20, paddingTop: 12, paddingBottom: 20, borderTopLeftRadius: 26,
    borderTopRightRadius: 26, backgroundColor: '#282828',
  },
  sheetHandle: {
    alignSelf: 'center', width: 40, height: 4, borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.28)', marginBottom: 17,
  },
  optionsTrackTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  optionsTrackArtist: { color: '#B3B3B3', fontSize: 11, marginTop: 3, marginBottom: 12 },
  optionsAction: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8,
    borderRadius: 10,
  },
  optionsActionIcon: { width: 32, color: '#FFFFFF', fontSize: 20 },
  optionsActionText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  sheetCancelButton: {
    height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.10)', marginTop: 9,
  },
  sheetCancelText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  metaModalBackdrop: {
    flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24,
    backgroundColor: 'rgba(0,0,0,0.62)',
  },
  metaModalCard: {
    width: '100%', maxWidth: 420, borderRadius: 16, overflow: 'hidden', padding: 16,
    backgroundColor: '#282828', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)',
  },
  metaModalTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '900', marginBottom: 12 },
  metaInput: {
    height: 44, borderRadius: 12, marginBottom: 9, paddingHorizontal: 12,
    backgroundColor: '#181818', color: '#FFFFFF', fontSize: 13,
  },
  metaModalActions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 4 },
  metaCancelButton: {
    height: 38, borderRadius: 19, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center',
  },
  metaCancelText: { color: '#B3B3B3', fontSize: 12, fontWeight: '800' },
  metaSaveButton: {
    height: 38, borderRadius: 19, paddingHorizontal: 18, marginLeft: 6,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#1DB954',
  },
  metaSaveText: { color: '#121212', fontSize: 12, fontWeight: '900' },
  drawerEmpty: { color: '#B3B3B3', textAlign: 'center', marginTop: 24, fontSize: 13 },
});
