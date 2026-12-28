import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as MediaLibrary from 'expo-media-library/legacy';
import { cleanPhoneTrackName, timestampValue } from '../utils/format';

export default function usePhoneAudioLibrary({ trackMeta, playHistory }) {
  const [phoneTracks, setPhoneTracks] = useState([]);
  const [phoneScanStatus, setPhoneScanStatus] = useState('');
  const [trackQuery, setTrackQuery] = useState('');
  const [trackSort, setTrackSort] = useState('Default');
  const scanRequestRef = useRef(0);
  const allTracks = useMemo(() => [...phoneTracks], [phoneTracks]);

  const getDisplayTrack = useCallback((track) => {
    const meta = trackMeta?.[track.id];
    return meta
      ? {
        ...track,
        title: meta.title || track.title,
        artist: meta.artist || track.artist,
        albumName: meta.albumName || track.albumName,
      }
      : track;
  }, [trackMeta]);

  const scanPhoneAudio = useCallback(async () => {
    const requestId = ++scanRequestRef.current;
    setPhoneScanStatus('Scanning...');
    try {
      let permission = await MediaLibrary.getPermissionsAsync(false, ['audio']);
      if (requestId !== scanRequestRef.current) return;
      if (!permission.granted && permission.canAskAgain) {
        permission = await MediaLibrary.requestPermissionsAsync(false, ['audio']);
        if (requestId !== scanRequestRef.current) return;
      }
      if (!permission.granted) {
        console.warn('Phone audio permission was not granted:', {
          status: permission.status,
          canAskAgain: permission.canAskAgain,
        });
        if (requestId === scanRequestRef.current) {
          setPhoneScanStatus(permission.canAskAgain ? 'Permission needed' : 'Blocked in Settings');
        }
        return;
      }

      const found = new Map();
      let after;
      let hasNextPage = true;
      let pageNumber = 0;
      while (hasNextPage) {
        const page = await MediaLibrary.getAssetsAsync({
          first: 250,
          after,
          mediaType: MediaLibrary.MediaType.audio,
          sortBy: [MediaLibrary.SortBy.modificationTime],
        });
        if (requestId !== scanRequestRef.current) return;
        pageNumber += 1;
        for (const asset of page.assets) {
          if (!asset.uri) {
            console.warn(`Phone audio "${asset.filename}" has no playable URI.`);
            continue;
          }
          const title = cleanPhoneTrackName(asset.filename);
          found.set(asset.id, {
            id: asset.id,
            filename: asset.filename,
            title,
            artist: 'Phone storage',
            query: title,
            uri: asset.uri,
            duration: asset.duration || 0,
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

      if (requestId !== scanRequestRef.current) return;
      const uniqueTracks = [...found.values()];
      setPhoneTracks(uniqueTracks);
      setPhoneScanStatus(uniqueTracks.length ? `${uniqueTracks.length} found` : 'No audio found');
    } catch (error) {
      console.warn('Phone audio scan failed:', error);
      if (requestId !== scanRequestRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
      setPhoneScanStatus(`Scan failed: ${message.slice(0, 80) || 'Unknown error'}`);
    }
  }, []);

  useEffect(() => {
    scanPhoneAudio();
  }, [scanPhoneAudio]);

  const filteredTracks = useMemo(() => {
    const query = trackQuery.trim().toLowerCase();
    const filtered = allTracks.filter((track) => {
      const display = getDisplayTrack(track);
      return !query || `${display.title} ${display.artist}`.toLowerCase().includes(query);
    });

    if (trackSort === 'Last Played') {
      filtered.sort((a, b) => (Number(playHistory[b.id]) || 0) - (Number(playHistory[a.id]) || 0));
    } else if (trackSort === 'Last Modified') {
      filtered.sort((a, b) => timestampValue(b.modifiedAt) - timestampValue(a.modifiedAt));
    } else if (trackSort === 'Newest') {
      filtered.sort((a, b) => timestampValue(b.addedAt) - timestampValue(a.addedAt));
    } else if (trackSort === 'Artist') {
      filtered.sort((a, b) => {
        const artistCompare = (getDisplayTrack(a).artist || '').localeCompare(getDisplayTrack(b).artist || '');
        return artistCompare || getDisplayTrack(a).title.localeCompare(getDisplayTrack(b).title);
      });
    }
    return filtered;
  }, [allTracks, getDisplayTrack, playHistory, trackQuery, trackSort]);

  return {
    allTracks,
    filteredTracks,
    getDisplayTrack,
    phoneScanStatus,
    scanPhoneAudio,
    setTrackQuery,
    setTrackSort,
    trackQuery,
    trackSort,
  };
}
