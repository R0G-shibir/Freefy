import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  FlatList,
  Image,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import Ionicons from '@expo/vector-icons/Ionicons';
import ScaleTouchable from './src/components/ScaleTouchable';
import LiquidGlassSurface from './src/components/LiquidGlassSurface';
import AnimatedLyricLine from './src/components/AnimatedLyricLine';
import LibraryModal from './src/components/LibraryModal';
import LyricsSearchModal from './src/components/LyricsSearchModal';
import TrackOptionsSheet from './src/components/TrackOptionsSheet';
import EditMetadataModal from './src/components/EditMetadataModal';
import usePhoneAudioLibrary from './src/hooks/usePhoneAudioLibrary';
import {
  fetchAndCacheLyrics,
  loadCachedLyrics,
  loadFailedTrackIds,
  loadIndexedTrackIds,
  loadJsonFile,
  PLAY_HISTORY_FILE,
  saveIndexedTrackIds,
  saveFailedTrackIds,
  saveLyricsToCache,
  savePlayHistory,
  saveTrackMetadata,
  searchLyricsManually,
  TRACK_META_FILE,
} from './src/services/lyricsStorage';
import {
  AI_METADATA_BATCH_SIZE,
  fetchAiMetadataBatch,
  getAiMetadataConfigStatus,
} from './src/services/metadataEnrichment';
import { writeTrackTags } from './src/services/trackTagWriter';
import { formatTime, formatTrackQuery, parseLRC } from './src/utils/format';
import styles from './src/theme/liquidGlassStyles';

const FALLBACK_ARTWORK = require('./assets/images/artwork-fallback.png');
const MAX_METADATA_INDEX_ATTEMPTS = 3;
const METADATA_RETRY_DELAY_MS = 1000;

function MusicApp() {
  const [currentSong, setCurrentSong] = useState(null);
  const [syncedLyrics, setSyncedLyrics] = useState([]);
  const [plainLyrics, setPlainLyrics] = useState('');
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const [lyricSource, setLyricSource] = useState(null);
  const [playNextQueue, setPlayNextQueue] = useState([]);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [searchLyricsOpen, setSearchLyricsOpen] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [manualResults, setManualResults] = useState([]);
  const [pastedLyrics, setPastedLyrics] = useState('');
  const [searchingLyrics, setSearchingLyrics] = useState(false);
  const [lyricError, setLyricError] = useState('');
  const [tracksOpen, setTracksOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [favoriteTracks, setFavoriteTracks] = useState({});
  const [shuffleEnabled, setShuffleEnabled] = useState(false);
  const [repeatMode, setRepeatMode] = useState('Off');
  const [playHistory, setPlayHistory] = useState({});
  const [trackMeta, setTrackMeta] = useState({});
  const [editMetaOpen, setEditMetaOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editArtist, setEditArtist] = useState('');
  const [editAlbumName, setEditAlbumName] = useState('');
  const [editMetaError, setEditMetaError] = useState('');
  const [loadingMetadataAi, setLoadingMetadataAi] = useState(false);
  const [metadataLoaded, setMetadataLoaded] = useState(false);
  const [albumName, setAlbumName] = useState('');
  const insets = useSafeAreaInsets();
  const lyricsRef = useRef(null);
  const lyricsRequestRef = useRef(0);
  const manualLyricsRequestRef = useRef(0);
  const shouldAutoPlayRef = useRef(null);
  const finishHandledRef = useRef(false);
  const currentSongRef = useRef(null);
  const trackMetaRef = useRef({});
  const indexedTrackIdsRef = useRef({});
  const metadataIndexQueueRef = useRef(Promise.resolve());
  const metadataIndexingIdsRef = useRef(new Set());
  const metadataIndexFailuresRef = useRef(new Set());
  const metadataAiRequestRef = useRef(0);
  const playNextQueueRef = useRef([]);
  const advanceRef = useRef(null);
  const lastRecordedPlayRef = useRef('');
  const autoScrollPauseRef = useRef(null);
  const progressWidthRef = useRef(0);
  const scrubTargetRef = useRef(0);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const player = useAudioPlayer(null, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);
  const playerDurationRef = useRef(status?.duration || 0);
  playerDurationRef.current = status?.duration || 0;
  const {
    allTracks,
    filteredTracks,
    getDisplayTrack,
    phoneScanStatus,
    scanPhoneAudio,
    setTrackQuery,
    setTrackSort,
    trackQuery,
    trackSort,
  } = usePhoneAudioLibrary({ trackMeta, playHistory });

  const recordTrackPlayed = useCallback((track) => {
    if (!track?.id) return;
    setPlayHistory((history) => {
      const nextHistory = { ...(history || {}), [track.id]: Date.now() };
      savePlayHistory(nextHistory).catch((error) => console.warn('Play history save failed:', error));
      return nextHistory;
    });
  }, []);

  const clearLyrics = useCallback((clearAlbum = false) => {
    setSyncedLyrics([]);
    setPlainLyrics('');
    if (clearAlbum) setAlbumName('');
  }, []);

  const refreshLyricsForMetadata = useCallback(async (track, updateCurrent = false) => {
    const isCurrentTrack = updateCurrent && currentSongRef.current?.id === track.id;
    const requestId = isCurrentTrack ? ++lyricsRequestRef.current : null;
    const metadata = trackMetaRef.current[track.id] || {};
    const display = {
      ...track,
      title: track.title || metadata.title,
      artist: track.artist || metadata.artist,
      albumName: track.albumName || metadata.albumName || '',
      duration: Number(track.duration) > 0
        ? Number(track.duration)
        : isCurrentTrack && Number(playerDurationRef.current) > 0
          ? Number(playerDurationRef.current)
          : 0,
      lyricOffsetSec: Number(metadata.lyricOffsetSec) || 0,
    };
    const lyricsTrack = {
      ...display,
      query: [display.title, display.artist, display.albumName].filter(Boolean).join(' '),
    };
    if (isCurrentTrack) {
      setLoadingLyrics(true);
      setLyricError('');
    }

    try {
      const lyrics = await fetchAndCacheLyrics(lyricsTrack, { preferFresh: true });
      if (!isCurrentTrack || requestId !== lyricsRequestRef.current
        || currentSongRef.current?.id !== track.id) return;
      if (lyrics?.syncedLyrics || lyrics?.plainLyrics) {
        applyLyrics(lyrics);
        setLyricSource('Saved Offline');
      } else {
        clearLyrics();
        setLyricError('No synced or plain lyrics were found for the enriched metadata.');
        setLyricSource(null);
      }
    } catch (error) {
      if (!isCurrentTrack || requestId !== lyricsRequestRef.current
        || currentSongRef.current?.id !== track.id) {
        console.warn('Metadata-driven lyrics lookup failed:', error);
        return;
      }
      console.warn('Metadata-driven lyrics lookup failed:', error);
      setLyricError('Lyrics lookup failed. Check your network connection or search manually.');
      setLyricSource(null);
    } finally {
      if (isCurrentTrack && requestId === lyricsRequestRef.current
        && currentSongRef.current?.id === track.id) {
        setLoadingLyrics(false);
      }
    }
  }, [clearLyrics]);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      loadJsonFile(TRACK_META_FILE, 'Track metadata'),
      loadJsonFile(PLAY_HISTORY_FILE, 'Play history'),
      loadIndexedTrackIds(),
      loadFailedTrackIds(),
    ]).then(([metadata, history, indexedIds, failedIds]) => {
      if (!mounted) return;
      trackMetaRef.current = metadata;
      indexedTrackIdsRef.current = indexedIds;
      metadataIndexFailuresRef.current = new Set(Object.keys(failedIds));
      setTrackMeta(metadata);
      setPlayHistory(history);
      setMetadataLoaded(true);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!metadataLoaded) return;
    const configStatus = getAiMetadataConfigStatus();
    console.info('AI metadata configuration:', configStatus);
    if (!configStatus.configured) {
      console.warn('Automatic AI metadata indexing is disabled: set EXPO_PUBLIC_AI_METADATA_API_URL and EXPO_PUBLIC_AI_METADATA_MODEL in the app build environment.');
      return;
    }
    if (!allTracks.length) {
      console.info('AI metadata indexing is waiting for the phone audio scan.');
      return;
    }
    const newTracks = allTracks.filter((track) => (
      !indexedTrackIdsRef.current[track.id]
      && !metadataIndexingIdsRef.current.has(track.id)
      && !metadataIndexFailuresRef.current.has(String(track.id))
      && !trackMetaRef.current[track.id]?.userEdited
    ));
    if (!newTracks.length) return;
    console.info('Starting automatic AI metadata indexing.', {
      candidateCount: newTracks.length,
      batchSize: AI_METADATA_BATCH_SIZE,
    });
    newTracks.forEach((track) => metadataIndexingIdsRef.current.add(track.id));

    const indexBatch = async () => {
      for (let offset = 0; offset < newTracks.length; offset += AI_METADATA_BATCH_SIZE) {
        const batch = newTracks.slice(offset, offset + AI_METADATA_BATCH_SIZE);
        let pendingTracks = batch;
        for (let attempt = 1; pendingTracks.length && attempt <= MAX_METADATA_INDEX_ATTEMPTS; attempt += 1) {
          console.info('Requesting AI metadata batch.', {
            batchNumber: Math.floor(offset / AI_METADATA_BATCH_SIZE) + 1,
            batchSize: pendingTracks.length,
            attempt,
            maxAttempts: MAX_METADATA_INDEX_ATTEMPTS,
          });
          let retryTracks = pendingTracks;
          try {
            const results = await fetchAiMetadataBatch(pendingTracks);
            const completedTracks = pendingTracks.filter((track) => results.has(String(track.id)));
            retryTracks = pendingTracks.filter((track) => !results.has(String(track.id)));
            console.info('AI metadata batch response received.', {
              requestedCount: pendingTracks.length,
              validCount: results.size,
              missingCount: retryTracks.length,
            });
            if (!results.size) {
              console.warn('AI metadata batch returned an empty results map.', {
                batchSize: pendingTracks.length,
                attempt,
              });
            }

            if (completedTracks.length) {
              const nextMeta = { ...trackMetaRef.current };
              let metadataChanged = false;
              for (const track of completedTracks) {
                const suggestion = results.get(String(track.id));
                const existing = nextMeta[track.id] || {};
                if (!suggestion || existing.userEdited) continue;
                nextMeta[track.id] = {
                  ...existing,
                  title: existing.title || suggestion.title,
                  artist: existing.artist || suggestion.artist,
                  albumName: existing.albumName || suggestion.albumName,
                };
                metadataChanged = true;
              }
              if (metadataChanged) {
                await saveTrackMetadata(nextMeta);
                trackMetaRef.current = nextMeta;
                setTrackMeta(nextMeta);
              }
              for (const track of completedTracks) {
                const metadata = nextMeta[track.id];
                if (!metadata || metadata.userEdited) continue;
                await writeTrackTags(track, metadata).catch((error) => {
                  console.warn('Best-effort audio tag update failed:', error);
                });
                refreshLyricsForMetadata(
                  { ...track, ...metadata },
                  currentSongRef.current?.id === track.id
                ).catch((error) => console.warn('Metadata-driven lyrics lookup failed:', error));
              }

              const nextIndexedIds = { ...indexedTrackIdsRef.current };
              for (const track of completedTracks) {
                nextIndexedIds[String(track.id)] = new Date().toISOString();
              }
              await saveIndexedTrackIds(nextIndexedIds);
              indexedTrackIdsRef.current = nextIndexedIds;
              completedTracks.forEach((track) => {
                metadataIndexFailuresRef.current.delete(String(track.id));
              });
            }
          } catch (error) {
            retryTracks = pendingTracks;
            const message = error instanceof Error ? error.message : String(error);
            console.warn('Incremental AI metadata indexing failed.', {
              batchSize: pendingTracks.length,
              attempt,
              error: message,
            });
          }

          if (retryTracks.length && attempt < MAX_METADATA_INDEX_ATTEMPTS) {
            console.warn('AI metadata batch was partial or unsuccessful; retrying only unindexed tracks.', {
              trackIds: retryTracks.map((track) => String(track.id)),
              nextAttempt: attempt + 1,
            });
            pendingTracks = retryTracks;
            await new Promise((resolve) => setTimeout(resolve, METADATA_RETRY_DELAY_MS * attempt));
          } else {
            if (retryTracks.length) {
              retryTracks.forEach((track) => metadataIndexFailuresRef.current.add(String(track.id)));
              await saveFailedTrackIds(Object.fromEntries(
                [...metadataIndexFailuresRef.current].map((id) => [id, new Date().toISOString()])
              )).catch((error) => {
                console.warn('Could not persist AI metadata retry state:', error);
              });
              console.warn('AI metadata retries exhausted; tracks remain unindexed and can be retried after a library rescan.', {
                failedCount: retryTracks.length,
                maxAttempts: MAX_METADATA_INDEX_ATTEMPTS,
              });
            }
            pendingTracks = [];
          }
        }
        batch.forEach((track) => metadataIndexingIdsRef.current.delete(track.id));
      }
    };

    const queuedIndex = metadataIndexQueueRef.current.then(indexBatch);
    metadataIndexQueueRef.current = queuedIndex.catch((error) => {
      newTracks.forEach((track) => metadataIndexingIdsRef.current.delete(track.id));
      console.warn('AI metadata indexing queue failed:', error);
    });
  }, [allTracks, metadataLoaded, refreshLyricsForMetadata]);

  useEffect(() => {
    setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
    }).catch((error) => console.warn('Audio mode setup failed:', error));
  }, []);

  useEffect(() => {
    currentSongRef.current = currentSong;
  }, [currentSong]);

  useEffect(() => {
    playNextQueueRef.current = playNextQueue;
  }, [playNextQueue]);

  useEffect(() => {
    if (currentSong && status?.isLoaded && shouldAutoPlayRef.current === currentSong.id) {
      shouldAutoPlayRef.current = null;
      recordTrackPlayed(currentSong);
      lastRecordedPlayRef.current = currentSong.id;
    }
  }, [currentSong, recordTrackPlayed, status?.isLoaded]);

  useEffect(() => {
    if (status?.playing && currentSong && lastRecordedPlayRef.current !== currentSong.id) {
      lastRecordedPlayRef.current = currentSong.id;
      recordTrackPlayed(currentSong);
    }
  }, [status?.playing, currentSong, recordTrackPlayed]);

  const applyLyrics = (lyrics) => {
    setAlbumName((currentAlbum) => lyrics?.albumName?.trim() || currentAlbum || '');
    setSyncedLyrics(lyrics?.syncedLyrics ? parseLRC(lyrics.syncedLyrics) : []);
    setPlainLyrics(lyrics?.plainLyrics || '');
    setLyricError(
      lyrics?.syncedLyrics || lyrics?.plainLyrics
        ? ''
        : 'No synced or plain lyrics were found.'
    );
  };

  const closeLyricSearch = useCallback(() => {
    manualLyricsRequestRef.current += 1;
    setSearchLyricsOpen(false);
    setSearchingLyrics(false);
    setManualResults([]);
    setPastedLyrics('');
  }, []);

  const openTracks = useCallback(() => {
    setTrackQuery('');
    setTracksOpen(true);
  }, [setTrackQuery]);

  const retryMetadataIndexing = useCallback(async () => {
    metadataIndexFailuresRef.current.clear();
    console.info('Retrying previously failed AI metadata tracks after a manual library rescan.');
    await saveFailedTrackIds({}).catch((error) => {
      console.warn('Could not clear persisted AI metadata retry state:', error);
    });
    await scanPhoneAudio();
  }, [scanPhoneAudio]);

  const openLyricSearch = () => {
    if (!currentSong) return;
    setManualQuery(formatTrackQuery(currentSong));
    closeLyricSearch();
    setLyricError('');
    setSearchLyricsOpen(true);
  };

  const openTrackMetaEditor = () => {
    if (!currentSong) return;
    const display = getDisplayTrack(currentSong);
    setEditTitle(display.title);
    setEditArtist(display.artist);
    setEditAlbumName(display.albumName || albumName || '');
    setEditMetaError('');
    setEditMetaOpen(true);
  };

  const closeTopmostSurface = useCallback(() => {
    if (editMetaOpen) {
      metadataAiRequestRef.current += 1;
      setLoadingMetadataAi(false);
      setEditMetaOpen(false);
    } else if (optionsOpen) {
      setOptionsOpen(false);
    } else if (searchLyricsOpen) {
      closeLyricSearch();
    } else if (tracksOpen) {
      setTracksOpen(false);
    } else {
      openTracks();
    }
    return true;
  }, [closeLyricSearch, editMetaOpen, openTracks, optionsOpen, searchLyricsOpen, tracksOpen]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', closeTopmostSurface);
    return () => subscription.remove();
  }, [closeTopmostSurface]);

  const saveTrackMeta = async () => {
    if (!currentSong) return;
    metadataAiRequestRef.current += 1;
    setLoadingMetadataAi(false);
    const title = editTitle.trim();
    const artist = editArtist.trim();
    const album = editAlbumName.trim();

    const display = getDisplayTrack(currentSong);
    const nextMeta = {
      ...trackMetaRef.current,
      [currentSong.id]: {
        ...(trackMetaRef.current[currentSong.id] || {}),
        title: title || display.title,
        artist: artist || display.artist,
        albumName: album || display.albumName || '',
        userEdited: true,
      },
    };
    trackMetaRef.current = nextMeta;
    setTrackMeta(nextMeta);
    const nextTitle = title || display.title;
    const nextArtist = artist || display.artist;
    const nextAlbum = album || display.albumName || '';
    setCurrentSong((song) => song ? {
      ...song,
      title: nextTitle,
      artist: nextArtist,
      albumName: nextAlbum,
      query: formatTrackQuery({ title: nextTitle, artist: nextArtist }),
    } : song);
    setAlbumName(nextAlbum);
    setEditMetaError('');
    refreshLyricsForMetadata({
      ...currentSong,
      title: nextTitle,
      artist: nextArtist,
      albumName: nextAlbum,
    }, true).catch((error) => console.warn('Metadata-driven lyrics lookup failed:', error));
    try {
      await saveTrackMetadata(nextMeta);
      writeTrackTags(currentSong, {
        title: nextTitle,
        artist: nextArtist,
        albumName: nextAlbum,
      }).catch((error) => console.warn('Best-effort audio tag update failed:', error));
      setEditMetaOpen(false);
    } catch (error) {
      console.warn('Track metadata update failed:', error);
      setEditMetaError('Metadata is updated in this session but could not be saved to storage.');
    }
  };

  const autoFillTrackMetadata = async () => {
    if (!currentSong) return;
    const track = {
      ...currentSong,
      title: editTitle.trim() || getDisplayTrack(currentSong).title,
      filename: currentSong.filename || currentSong.title,
    };
    const requestId = ++metadataAiRequestRef.current;
    console.info('Starting manual AI metadata autofill.', { trackId: track.id });
    setLoadingMetadataAi(true);
    setEditMetaError('');
    try {
      const results = await fetchAiMetadataBatch([track]);
      const suggestion = results.get(String(track.id));
      if (!suggestion) throw new Error('AI did not return valid metadata for this track.');
      if (requestId !== metadataAiRequestRef.current) return;
      setEditTitle(suggestion.title);
      setEditArtist(suggestion.artist);
      setEditAlbumName(suggestion.albumName);
    } catch (error) {
      if (requestId === metadataAiRequestRef.current) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn('Manual AI metadata autofill failed.', {
          trackId: track.id,
          error: message,
        });
        setEditMetaError(message || 'AI metadata lookup failed. Please try again.');
      }
    } finally {
      if (requestId === metadataAiRequestRef.current) setLoadingMetadataAi(false);
    }
  };

  const searchLyrics = async () => {
    const query = manualQuery.trim();
    if (!query || !currentSong) return;
    const track = currentSong;
    const requestId = ++manualLyricsRequestRef.current;
    setSearchingLyrics(true);
    setManualResults([]);
    setLyricError('');
    try {
      const result = await searchLyricsManually(query, track);
      if (requestId !== manualLyricsRequestRef.current
        || currentSongRef.current?.id !== track.id) return;
      setManualResults(result.matches);
      setLyricError(result.error);
    } catch (error) {
      console.warn('Manual lyrics search failed:', error);
      if (requestId === manualLyricsRequestRef.current
        && currentSongRef.current?.id === track.id) {
        setLyricError('Lyrics search failed. Check your network connection and try again.');
      }
    } finally {
      if (requestId === manualLyricsRequestRef.current) setSearchingLyrics(false);
    }
  };

  const selectManualLyrics = async (match) => {
    if (!currentSong) return;
    const track = currentSong;
    const requestId = ++manualLyricsRequestRef.current;
    setSearchingLyrics(false);
    const lyrics = {
      syncedLyrics: match.syncedLyrics || null,
      plainLyrics: match.plainLyrics || null,
      albumName: match.albumName?.trim() || '',
    };
    if (!lyrics.syncedLyrics && !lyrics.plainLyrics) {
      setLyricError('The selected result has neither synced nor plain lyrics.');
      return;
    }
    try {
      await saveLyricsToCache(track, {
        ...lyrics,
        trackName: match.trackName || track.title,
        artistName: match.artistName || track.artist,
        albumName: match.albumName?.trim() || '',
      });
    } catch (error) {
      console.warn('Selected lyrics could not be saved:', error);
      if (requestId === manualLyricsRequestRef.current) {
        setLyricError('Could not save lyrics offline. Please try again.');
      }
      return;
    }
    if (requestId !== manualLyricsRequestRef.current || currentSongRef.current?.id !== track.id) return;
    applyLyrics(lyrics);
    setLyricSource('Saved Offline');
    closeLyricSearch();
    setLyricError('');
  };

  const savePastedLyrics = async () => {
    if (!currentSong) return;
    const track = currentSong;
    const requestId = ++manualLyricsRequestRef.current;
    setSearchingLyrics(false);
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
      trackName: track.title,
      artistName: track.artist,
      albumName: albumName?.trim() || '',
    };
    try {
      await saveLyricsToCache(track, payload);
    } catch (error) {
      console.warn('Pasted lyrics could not be saved:', error);
      if (requestId === manualLyricsRequestRef.current) {
        setLyricError('Could not save lyrics offline. Please try again.');
      }
      return;
    }
    if (requestId !== manualLyricsRequestRef.current || currentSongRef.current?.id !== track.id) return;
    applyLyrics(payload);
    setLyricSource('Saved Offline');
    setLyricError('');
    closeLyricSearch();
  };

  const handleSelectSong = async (song) => {
    manualLyricsRequestRef.current += 1;
    const displaySong = {
      ...song,
      ...getDisplayTrack(song),
    };
    const requestId = ++lyricsRequestRef.current;
    shouldAutoPlayRef.current = displaySong.id;
    lastRecordedPlayRef.current = displaySong.id;
    finishHandledRef.current = false;
    player.replace(displaySong.source || displaySong.uri);
    player.play();
    setCurrentSong(displaySong);
    clearLyrics(true);
    setAlbumName(displaySong.albumName || '');
    setLyricSource(null);
    closeLyricSearch();
    setLyricError('');
    setLoadingLyrics(true);
    setManualQuery(formatTrackQuery(displaySong));

    try {
      const cached = await loadCachedLyrics(displaySong);
      if (requestId !== lyricsRequestRef.current) return;
      if (cached) {
        applyLyrics(cached);
        setLyricSource('Saved Offline');
      } else {
        const lyricsTrack = {
          ...displaySong,
          query: [displaySong.title, displaySong.artist, displaySong.albumName]
            .filter(Boolean)
            .join(' '),
        };
        const fetched = await fetchAndCacheLyrics(lyricsTrack);
        if (requestId !== lyricsRequestRef.current) return;
        if (fetched?.syncedLyrics || fetched?.plainLyrics) {
          applyLyrics(fetched);
          setLyricSource('Saved Offline');
        } else {
          applyLyrics(null);
          setLyricSource(null);
          setManualQuery(formatTrackQuery(displaySong));
          setSearchLyricsOpen(true);
        }
      }
    } catch (error) {
      if (requestId === lyricsRequestRef.current) {
        console.warn('Lyrics fetch failed:', error);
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
    fetchAndCacheLyrics(track).catch((error) => {
      console.warn('Queued track lyrics prefetch failed:', error);
    });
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
    } else if (status?.playing) {
      player.pause();
    } else {
      recordTrackPlayed(currentSong);
      lastRecordedPlayRef.current = currentSong.id;
      player.play();
    }
  };

  const activeLineIndex = useMemo(() => {
    if (!syncedLyrics.length || !Number.isFinite(status?.currentTime)) return -1;
    const offset = Number(trackMeta[currentSong?.id]?.lyricOffsetSec) || 0;
    const lyricTime = status.currentTime + offset;
    let index = -1;
    for (let i = 0; i < syncedLyrics.length; i += 1) {
      if (lyricTime >= syncedLyrics[i].time) index = i;
      else break;
    }
    return index;
  }, [currentSong?.id, syncedLyrics, status?.currentTime, trackMeta]);

  const nudgeLyricsOffset = (amount) => {
    if (!currentSong) return;
    const existing = trackMetaRef.current[currentSong.id] || {};
    const currentOffset = Number(existing.lyricOffsetSec) || 0;
    const nextOffset = Math.round((currentOffset + amount) * 10) / 10;
    const nextMeta = {
      ...trackMetaRef.current,
      [currentSong.id]: { ...existing, lyricOffsetSec: nextOffset },
    };
    trackMetaRef.current = nextMeta;
    setTrackMeta(nextMeta);
    saveTrackMetadata(nextMeta).catch((error) => {
      console.warn('Lyric offset save failed:', error);
    });
  };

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
      syncedLyrics.length > 0
      && activeLineIndex >= 0
      && activeLineIndex < syncedLyrics.length
      && lyricsRef.current
      && !isScrubbing
      && !autoScrollPauseRef.current
    ) {
      lyricsRef.current.scrollToIndex({ index: activeLineIndex, animated: true, viewPosition: 0.5 });
    }
  }, [activeLineIndex, isScrubbing, syncedLyrics.length]);

  const duration = status?.duration || 0;
  const currentTime = status?.currentTime || 0;
  const currentLyricOffset = Number(trackMeta[currentSong?.id]?.lyricOffsetSec) || 0;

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
  const handleScrubMove = (event) => updateScrubPosition(event.nativeEvent);
  const handleScrubRelease = (event) => {
    updateScrubPosition(event.nativeEvent);
    const target = Math.max(0, Math.min(duration, scrubTargetRef.current));
    if (duration > 0 && Number.isFinite(duration) && Number.isFinite(target)) player.seekTo(target);
    setIsScrubbing(false);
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
          { color: 'rgba(10,132,255,0.25)', size: 340, top: -110, left: -150 },
          { color: 'rgba(100,210,255,0.18)', size: 280, top: 180, right: -145 },
          { color: 'rgba(48,209,88,0.12)', size: 300, top: 400, left: -130 },
        ].map((orb) => (
          <View
            key={orb.color}
            style={[
              styles.ambientGradientBand,
              styles.ambientOrb,
              {
                width: orb.size,
                height: orb.size,
                top: orb.top,
                left: orb.left,
                right: orb.right,
                backgroundColor: orb.color,
                shadowColor: orb.color,
              },
            ]}
          />
        ))}
      </View>

      <SafeAreaView
        edges={['top', 'bottom']}
        style={[styles.safeArea, { paddingBottom: Math.max(insets.bottom, 8) }]}
      >
        <View style={styles.headerRow}>
          <ScaleTouchable style={styles.headerIconButton} onPress={openTracks} accessibilityLabel="Open Your Library">
            <Ionicons name="chevron-down" size={23} color="#F5F7FA" />
          </ScaleTouchable>
          <View style={styles.headerTrackLabel}>
            <Text style={styles.headerEyebrow}>PLAYING FROM PHONE STORAGE</Text>
            <Text style={styles.headerTrackTitle}>Local Tracks</Text>
          </View>
          <ScaleTouchable
            style={styles.headerIconButton}
            onPress={() => setOptionsOpen(true)}
            accessibilityLabel="Track options"
          >
            <Ionicons name="ellipsis-horizontal" size={24} color="#F5F7FA" />
          </ScaleTouchable>
        </View>

        <View style={styles.playerCard}>
          <View style={styles.nowPlayingRow}>
            <ScaleTouchable
              style={styles.trackArtwork}
              onPress={openTrackMetaEditor}
              accessibilityLabel="Edit track metadata"
            >
              <Image source={FALLBACK_ARTWORK} style={styles.artworkFallbackImage} resizeMode="cover" />
            </ScaleTouchable>
            <ScaleTouchable
              style={styles.trackTextWrap}
              onPress={openTrackMetaEditor}
              accessibilityLabel="Edit track metadata"
            >
              <Text style={styles.nowTitle} numberOfLines={1}>
                {currentSong ? getDisplayTrack(currentSong).title : 'Choose a track'}
              </Text>
              <Text style={styles.nowArtist} numberOfLines={1}>
                {currentSong ? getDisplayTrack(currentSong).artist : 'Open Your Library'}
              </Text>
              <Text style={styles.nowAlbum} numberOfLines={1}>
                {currentSong
                  ? albumName || getDisplayTrack(currentSong).albumName || 'Phone storage'
                  : 'Local music library'}
              </Text>
            </ScaleTouchable>
            <ScaleTouchable
              style={[styles.favoriteButton, currentSong && favoriteTracks[currentSong.id] && styles.favoriteButtonActive]}
              onPress={toggleFavorite}
              accessibilityLabel={currentSong && favoriteTracks[currentSong.id] ? 'Remove favorite' : 'Add favorite'}
            >
              <Ionicons
                name={currentSong && favoriteTracks[currentSong.id] ? 'heart' : 'heart-outline'}
                size={25}
                color={currentSong && favoriteTracks[currentSong.id] ? '#FF2D55' : 'rgba(245,247,250,0.62)'}
              />
            </ScaleTouchable>
          </View>

          <LiquidGlassSurface style={styles.lyricsBox}>
            <View style={styles.lyricsHeader}>
              <Text style={styles.lyricsHeading}>LYRICS</Text>
              <View style={styles.lyricsHeaderActions}>
                <ScaleTouchable
                  style={styles.lyricOffsetButton}
                  onPress={() => nudgeLyricsOffset(-0.5)}
                  disabled={!currentSong}
                  accessibilityLabel="Move lyrics 0.5 seconds earlier"
                >
                  <Text style={styles.lyricOffsetButtonText}>-0.5s</Text>
                </ScaleTouchable>
                <Text style={styles.lyricOffsetValue}>
                  {currentLyricOffset > 0 ? '+' : ''}{currentLyricOffset.toFixed(1)}s
                </Text>
                <ScaleTouchable
                  style={styles.lyricOffsetButton}
                  onPress={() => nudgeLyricsOffset(0.5)}
                  disabled={!currentSong}
                  accessibilityLabel="Move lyrics 0.5 seconds later"
                >
                  <Text style={styles.lyricOffsetButtonText}>+0.5s</Text>
                </ScaleTouchable>
                <ScaleTouchable style={styles.lyricsSearchPill} onPress={openLyricSearch}>
                  <Text style={styles.lyricsSearchPillText}>Search Lyrics</Text>
                </ScaleTouchable>
              </View>
            </View>
            {loadingLyrics ? (
              <ActivityIndicator color="#F5F7FA" />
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
                    onPress={() => {
                      const target = item.time - currentLyricOffset;
                      player.seekTo(Math.max(0, duration > 0 ? Math.min(duration, target) : target));
                    }}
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
                renderItem={({ item }) => <Text style={styles.lyricLine} includeFontPadding>{item.trim()}</Text>}
              />
            ) : (
              <Text style={[styles.mutedText, lyricError ? styles.lyricErrorText : null]}>
                {lyricError || 'Lyrics will appear here'}
              </Text>
            )}
          </LiquidGlassSurface>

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
              <ScaleTouchable
                style={[styles.transportUtilityButton, shuffleEnabled && styles.transportUtilityActive]}
                onPress={() => setShuffleEnabled((enabled) => !enabled)}
                accessibilityLabel={shuffleEnabled ? 'Turn shuffle off' : 'Turn shuffle on'}
              >
                <Ionicons name="shuffle" size={22} color={shuffleEnabled ? '#64D2FF' : 'rgba(245,247,250,0.62)'} />
              </ScaleTouchable>
              <ScaleTouchable style={styles.transportSideButton} onPress={playPreviousTrack} accessibilityLabel="Previous track">
                <Ionicons name="play-skip-back" size={23} color="#F5F7FA" />
              </ScaleTouchable>
              <ScaleTouchable
                style={styles.playButton}
                onPress={togglePlayback}
                accessibilityLabel={status?.playing ? 'Pause' : 'Play'}
              >
                <Ionicons name={status?.playing ? 'pause' : 'play'} size={25} color="#06080F" />
              </ScaleTouchable>
              <ScaleTouchable style={styles.transportSideButton} onPress={playNextTrack} accessibilityLabel="Next track">
                <Ionicons name="play-skip-forward" size={23} color="#F5F7FA" />
              </ScaleTouchable>
              <ScaleTouchable
                style={[styles.transportUtilityButton, repeatMode !== 'Off' && styles.transportUtilityActive]}
                onPress={cycleRepeatMode}
                accessibilityLabel={`Repeat ${repeatMode.toLowerCase()}`}
              >
                <Ionicons
                  name={repeatMode === 'Off' ? 'repeat-outline' : 'repeat'}
                  size={21}
                  color={repeatMode !== 'Off' ? '#64D2FF' : 'rgba(245,247,250,0.62)'}
                />
                {repeatMode === 'One' ? <Text style={styles.repeatOneBadge}>1</Text> : null}
              </ScaleTouchable>
            </View>

            <View style={styles.bottomActionStrip}>
              <View style={styles.offlineStatus}>
                <Ionicons name="checkmark-circle" size={14} color="#30D158" style={styles.offlineCheck} />
                <Text style={styles.offlineStatusText}>{lyricSource || 'Ready'}</Text>
              </View>
              <View style={styles.bottomActionButtons}>
                <ScaleTouchable style={styles.bottomActionButton} onPress={openLyricSearch} accessibilityLabel="Search lyrics">
                  <Ionicons name="search" size={14} color="rgba(245,247,250,0.62)" />
                  <Text style={styles.bottomActionText}>Lyrics</Text>
                </ScaleTouchable>
                <ScaleTouchable
                  style={styles.bottomActionButton}
                  onPress={openTracks}
                  accessibilityLabel={`Open queue, ${playNextQueue.length} tracks`}
                >
                  <Ionicons name="list" size={15} color="rgba(245,247,250,0.62)" />
                  <Text style={styles.bottomActionText}>{playNextQueue.length}</Text>
                </ScaleTouchable>
              </View>
            </View>
          </View>
        </View>
      </SafeAreaView>

      <LibraryModal
        visible={tracksOpen}
        onClose={() => setTracksOpen(false)}
        onRequestClose={closeTopmostSurface}
        trackQuery={trackQuery}
        setTrackQuery={setTrackQuery}
        phoneScanStatus={phoneScanStatus}
        scanPhoneAudio={retryMetadataIndexing}
        trackSort={trackSort}
        setTrackSort={setTrackSort}
        filteredTracks={filteredTracks}
        currentSong={currentSong}
        getDisplayTrack={getDisplayTrack}
        onSelectTrack={handleSelectSong}
        onQueueTrack={addToPlayNext}
        status={status}
        togglePlayback={togglePlayback}
        progressWidth={progressWidth}
      />
      <LyricsSearchModal
        visible={searchLyricsOpen}
        onClose={closeLyricSearch}
        onRequestClose={closeTopmostSurface}
        manualQuery={manualQuery}
        setManualQuery={setManualQuery}
        searchLyrics={searchLyrics}
        searching={searchingLyrics}
        manualResults={manualResults}
        selectLyrics={selectManualLyrics}
        lyricError={lyricError}
        pastedLyrics={pastedLyrics}
        setPastedLyrics={setPastedLyrics}
        savePastedLyrics={savePastedLyrics}
      />
      <TrackOptionsSheet
        visible={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        onRequestClose={closeTopmostSurface}
        currentSong={currentSong}
        getDisplayTrack={getDisplayTrack}
        onSearchLyrics={() => {
          setOptionsOpen(false);
          openLyricSearch();
        }}
        onEditMetadata={() => {
          setOptionsOpen(false);
          openTrackMetaEditor();
        }}
        bottomInset={insets.bottom}
      />
      <EditMetadataModal
        visible={editMetaOpen}
        onClose={() => {
          metadataAiRequestRef.current += 1;
          setLoadingMetadataAi(false);
          setEditMetaOpen(false);
        }}
        onRequestClose={closeTopmostSurface}
        title={editTitle}
        setTitle={setEditTitle}
        artist={editArtist}
        setArtist={setEditArtist}
        albumName={editAlbumName}
        setAlbumName={setEditAlbumName}
        onSave={saveTrackMeta}
        onAutoFill={autoFillTrackMetadata}
        aiLoading={loadingMetadataAi}
        aiError={editMetaError}
      />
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
