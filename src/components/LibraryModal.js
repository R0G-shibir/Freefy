import React from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import ScaleTouchable from './ScaleTouchable';
import LiquidGlassSurface from './LiquidGlassSurface';
import styles from '../theme/liquidGlassStyles';

const FALLBACK_ARTWORK = require('../../assets/images/artwork-fallback.png');

export default function LibraryModal({
  visible,
  onClose,
  onRequestClose = onClose,
  trackQuery,
  setTrackQuery,
  phoneScanStatus,
  scanPhoneAudio,
  trackSort,
  setTrackSort,
  filteredTracks,
  currentSong,
  getDisplayTrack,
  onSelectTrack,
  onQueueTrack,
  status,
  togglePlayback,
  progressWidth,
}) {
  const playTrack = (track) => {
    onSelectTrack(track);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onRequestClose}>
      <SafeAreaView style={styles.libraryScreen} edges={['top', 'bottom']}>
        <View style={styles.libraryContent}>
          <View style={styles.drawerHeader}>
            <View style={styles.libraryTitleGroup}>
              <View style={styles.libraryAvatar}>
                <Ionicons name="person" size={16} color="#06080F" />
              </View>
              <Text style={styles.drawerTitle}>Your Library</Text>
            </View>
            <ScaleTouchable style={styles.drawerClose} onPress={onClose} accessibilityLabel="Back to Now Playing">
              <Ionicons name="chevron-up" size={22} color="#F5F7FA" />
            </ScaleTouchable>
          </View>

          <View style={styles.librarySearchBox}>
            <Ionicons name="search" size={20} color="rgba(245,247,250,0.62)" style={styles.searchIcon} />
            <TextInput
              value={trackQuery}
              onChangeText={setTrackQuery}
              placeholder="Search in local tracks"
              placeholderTextColor="rgba(245,247,250,0.42)"
              style={styles.trackSearchInput}
              returnKeyType="search"
            />
          </View>

          <View style={styles.phoneScanRow}>
            <ScaleTouchable style={styles.phoneScanButton} onPress={scanPhoneAudio}>
              <Text style={styles.phoneScanText}>Scan Phone Audio</Text>
            </ScaleTouchable>
            {phoneScanStatus ? (
              <Text
                style={[styles.phoneScanStatus, phoneScanStatus === 'Blocked in Settings' && styles.phoneScanBlocked]}
                numberOfLines={2}
              >
                {phoneScanStatus}
              </Text>
            ) : null}
            {phoneScanStatus === 'Blocked in Settings' ? (
              <ScaleTouchable
                style={styles.openSettingsButton}
                onPress={() => Linking.openSettings().catch((error) => {
                  console.warn('Could not open app settings:', error);
                })}
              >
                <Text style={styles.openSettingsText}>Open Settings</Text>
              </ScaleTouchable>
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
                <ScaleTouchable
                  key={sort}
                  style={[styles.sortPill, selected && styles.sortPillActive]}
                  onPress={() => setTrackSort(value)}
                >
                  <Text style={[styles.sortPillText, selected && styles.sortPillTextActive]}>{sort}</Text>
                </ScaleTouchable>
              );
            })}
          </ScrollView>

          <FlatList
            style={styles.libraryTrackList}
            data={filteredTracks}
            keyExtractor={(track) => track.id}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.trackListContent}
            renderItem={({ item }) => {
              const isSelected = currentSong?.id === item.id;
              const displayTrack = getDisplayTrack(item);
              return (
                <Pressable
                  style={[styles.songRow, isSelected && styles.selectedSongRow]}
                  onPress={() => playTrack(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`Play ${displayTrack.title} by ${displayTrack.artist}`}
                >
                  <View style={styles.smallArtwork}>
                    <Image source={FALLBACK_ARTWORK} style={styles.smallArtworkImage} resizeMode="cover" />
                  </View>
                  <View style={styles.songTextWrap}>
                    <Text style={[styles.songTitle, isSelected && styles.selectedText]} numberOfLines={1}>
                      {displayTrack.title}
                    </Text>
                    <Text style={styles.songArtist} numberOfLines={1}>{displayTrack.artist}</Text>
                  </View>
                  <ScaleTouchable
                    style={styles.queueTrackButton}
                    onPress={(event) => {
                      event.stopPropagation();
                      onQueueTrack(item);
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityLabel={`Add ${displayTrack.title} to queue`}
                  >
                    <Ionicons name="add" size={25} color="#F5F7FA" />
                  </ScaleTouchable>
                </Pressable>
              );
            }}
            ListEmptyComponent={<Text style={styles.drawerEmpty}>No matching tracks</Text>}
          />
          <LiquidGlassSurface style={styles.miniPlayer}>
            <View style={styles.miniPlayerTopRow}>
              <ScaleTouchable style={styles.miniPlayerMain} onPress={onClose}>
                <View style={styles.miniArtwork}>
                  <Image source={FALLBACK_ARTWORK} style={styles.miniArtworkImage} resizeMode="cover" />
                </View>
                <View style={styles.miniTextWrap}>
                  <Text style={styles.miniTitle} numberOfLines={1}>
                    {currentSong ? getDisplayTrack(currentSong).title : 'Nothing playing'}
                  </Text>
                  <Text style={styles.miniArtist} numberOfLines={1}>
                    {currentSong ? getDisplayTrack(currentSong).artist : 'Scan your phone audio'}
                  </Text>
                </View>
              </ScaleTouchable>
              <ScaleTouchable
                style={styles.miniPlayButton}
                onPress={togglePlayback}
                accessibilityLabel={status?.playing ? 'Pause' : 'Play'}
              >
                {status ? (
                  <Ionicons name={status.playing ? 'pause' : 'play'} size={19} color="#F5F7FA" />
                ) : <ActivityIndicator color="#F5F7FA" />}
              </ScaleTouchable>
            </View>
            <View style={styles.miniProgressTrack}>
              <Animated.View style={[styles.miniProgressFill, { width: progressWidth }]} />
            </View>
          </LiquidGlassSurface>
        </View>
      </SafeAreaView>
    </Modal>
  );
}
