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
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import ScaleTouchable from './src/components/ScaleTouchable';
import AnimatedLyricLine from './src/components/AnimatedLyricLine';
import LibraryModal from './src/components/LibraryModal';
import LyricsSearchModal from './src/components/LyricsSearchModal';
import TrackOptionsSheet from './src/components/TrackOptionsSheet';
import EditMetadataModal from './src/components/EditMetadataModal';
import usePhoneAudioLibrary from './src/hooks/usePhoneAudioLibrary';
import {
  fetchAndCacheLyrics,
  loadCachedLyrics,
  loadJsonFile,
  PLAY_HISTORY_FILE,
  saveLyricsToCache,
  savePlayHistory,
  saveTrackMetadata,
  searchLyricsManually,
  TRACK_META_FILE,
} from './src/services/lyricsStorage';
import { formatTime, parseLRC } from './src/utils/format';
import styles from './src/theme/liquidGlassStyles';

const FALLBACK_ARTWORK = require('./assets/images/artwork-fallback.png');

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
  const [albumName, setAlbumName] = useState('');
  const insets = useSafeAreaInsets();
  const lyricsRef = useRef(null);
  const lyricsRequestRef = useRef(0);
  const shouldAutoPlayRef = useRef(null);
  const finishHandledRef = useRef(false);
  const currentSongRef = useRef(null);
  const playNextQueueRef = useRef([]);
  const advanceRef = useRef(null);
  const lastRecordedPlayRef = useRef('');
  const autoScrollPauseRef = useRef(null);
  const progressWidthRef = useRef(0);
  const scrubTargetRef = useRef(0);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const player = useAudioPlayer(null, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);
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

  useEffect(() => {
    let mounted = true;
    Promise.all([
      loadJsonFile(TRACK_META_FILE, 'Track metadata'),
      loadJsonFile(PLAY_HISTORY_FILE, 'Play history'),
    ]).then(([metadata, history]) => {
      if (!mounted) return;
      setTrackMeta(metadata);
      setPlayHistory(history);
    });
    return () => { mounted = false; };
  }, []);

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
    setAlbumName(lyrics?.albumName?.trim() || '');
    setSyncedLyrics(lyrics?.syncedLyrics ? parseLRC(lyrics.syncedLyrics) : []);
    setPlainLyrics(lyrics?.plainLyrics || '');
    setLyricError(
      lyrics?.syncedLyrics || lyrics?.plainLyrics
        ? ''
        : 'No synced or plain lyrics were found.'
    );
  };

  const closeLyricSearch = useCallback(() => {
    setSearchLyricsOpen(false);
    setManualResults([]);
    setPastedLyrics('');
  }, []);

  const openLyricSearch = () => {
    if (!currentSong) return;
    setManualQuery(`${currentSong.title} ${currentSong.artist}`.trim());
    setManualResults([]);
    setPastedLyrics('');
    setLyricError('');
    setSearchLyricsOpen(true);
  };

  const openTrackMetaEditor = () => {
    if (!currentSong) return;
    const display = getDisplayTrack(currentSong);
    setEditTitle(display.title);
    setEditArtist(display.artist);
    setEditMetaOpen(true);
  };

  const closeTopmostSurface = useCallback(() => {
    if (editMetaOpen) {
      setEditMetaOpen(false);
    } else if (optionsOpen) {
      setOptionsOpen(false);
    } else if (searchLyricsOpen) {
      closeLyricSearch();
    } else if (tracksOpen) {
      setTracksOpen(false);
    } else {
      return false;
    }
    return true;
  }, [closeLyricSearch, editMetaOpen, optionsOpen, searchLyricsOpen, tracksOpen]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', closeTopmostSurface);
    return () => subscription.remove();
  }, [closeTopmostSurface]);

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
    await saveTrackMetadata(nextMeta);
  };

  const searchLyrics = async () => {
    const query = manualQuery.trim();
    if (!query || !currentSong) return;
    setSearchingLyrics(true);
    setManualResults([]);
    setLyricError('');
    try {
      const result = await searchLyricsManually(query, currentSong);
      setManualResults(result.matches);
      setLyricError(result.error);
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
    closeLyricSearch();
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
    shouldAutoPlayRef.current = song.id;
    lastRecordedPlayRef.current = song.id;
    finishHandledRef.current = false;
    player.replace(song.source || song.uri);
    player.play();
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
    if (!syncedLyrics.length || !status?.currentTime) return -1;
    let index = -1;
    for (let i = 0; i < syncedLyrics.length; i += 1) {
      if (status.currentTime >= syncedLyrics[i].time) index = i;
      else break;
    }
    return index;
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

  const openTracks = () => {
    setTrackQuery('');
    setTracksOpen(true);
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
                {currentSong ? albumName || currentSong.albumName || 'Phone storage' : 'Local music library'}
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

          <BlurView tint="dark" intensity={48} style={styles.lyricsBox}>
            <View style={styles.lyricsHeader}>
              <Text style={styles.lyricsHeading}>LYRICS</Text>
              <ScaleTouchable style={styles.lyricsSearchPill} onPress={openLyricSearch}>
                <Text style={styles.lyricsSearchPillText}>Search Lyrics</Text>
              </ScaleTouchable>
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
                renderItem={({ item }) => <Text style={styles.lyricLine} includeFontPadding>{item.trim()}</Text>}
              />
            ) : (
              <Text style={[styles.mutedText, lyricError ? styles.lyricErrorText : null]}>
                {lyricError || 'Lyrics will appear here'}
              </Text>
            )}
          </BlurView>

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
        scanPhoneAudio={scanPhoneAudio}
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
        onClose={() => setEditMetaOpen(false)}
        onRequestClose={closeTopmostSurface}
        title={editTitle}
        setTitle={setEditTitle}
        artist={editArtist}
        setArtist={setEditArtist}
        onSave={saveTrackMeta}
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
